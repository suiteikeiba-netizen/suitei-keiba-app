"use client"

import { useEffect, useState } from "react"
import { NameSuggest } from "@/components/name-suggest"
import { cachedJson } from "@/lib/client-cache"
import { COURSE_CATALOG, courseLabel, isKnownVenue, surfaceShort } from "@/lib/courses"
import type { NameCount } from "@/lib/name-rank"
import type { BiasItem, CourseReport, CourseSlice, JockeyReport, StatLine } from "@/lib/profile-agg"
import { recordLabel, type Summary } from "@/lib/stats"
import { cn } from "@/lib/utils"

type CourseTarget = { venue: string; surface: string; distance: number }
type LabTab = "jockey" | "course"

export function jockeyLabQuery(name: string, course: string) {
  const params = new URLSearchParams({ lab: "jockey" })
  if (name) params.set("jockey", name)
  if (course) params.set("jcourse", course)
  return params.toString()
}

export function courseLabQuery(course: CourseTarget | null) {
  const params = new URLSearchParams({ lab: "course" })
  if (!course) return params.toString()
  params.set("venue", course.venue)
  params.set("surface", course.surface)
  params.set("distance", String(course.distance))
  return params.toString()
}

export function labQueryFrom(params: URLSearchParams) {
  const next = new URLSearchParams()
  for (const key of ["lab", "jockey", "jcourse", "venue", "surface", "distance"]) {
    const value = params.get(key)
    if (value) next.set(key, value)
  }
  return next.toString()
}

function slashDate(iso: string) {
  return iso.replaceAll("-", "/")
}

function roiTone(value: number, starts: number) {
  if (starts <= 0) return "empty" as const
  if (value >= 100) return "hot" as const
  if (value < 60) return "cold" as const
  return "flat" as const
}

function RoiNum({
  value,
  starts,
  kind,
  size = "table",
}: {
  value: number
  starts: number
  kind: "win" | "place"
  size?: "table" | "hero" | "card"
}) {
  const tone = roiTone(value, starts)
  const hot = kind === "win" ? "font-bold text-emerald-300" : "font-bold text-sky-300"
  return (
    <span
      className={cn(
        "tabular-nums",
        size === "hero" && "text-2xl leading-none sm:text-4xl",
        size === "card" && "text-xl leading-none",
        size === "table" && "text-[13px] leading-none sm:text-sm",
        tone === "empty" && "text-muted-foreground",
        tone === "flat" && "text-foreground",
        tone === "cold" && "font-medium text-amber-200/80",
        tone === "hot" && hot
      )}
      title={tone === "hot" ? "回収率100%以上" : tone === "cold" ? "回収率60%未満" : undefined}
    >
      {tone === "empty" ? "—" : `${value.toFixed(1)}%`}
    </span>
  )
}

function RateNum({ value, starts }: { value: number; starts: number }) {
  return <span className="tabular-nums">{starts > 0 ? `${value.toFixed(1)}%` : "—"}</span>
}

function rowTone(summary: Summary) {
  if (summary.starts > 0 && (summary.winRoi >= 100 || summary.placeRoi >= 100)) {
    return { row: "bg-emerald-400/10", sticky: "bg-[#14352c]" }
  }
  if (summary.starts > 0 && summary.winRoi < 60) {
    return { row: "bg-amber-400/10", sticky: "bg-[#3a301c]" }
  }
  return { row: "", sticky: "bg-card" }
}

function Legend() {
  return (
    <p className="text-[12px] leading-5 text-[#C9D2CB]">
      <span className="font-bold text-emerald-300">緑</span>
      は単勝、<span className="font-bold text-sky-300">青</span>
      は複勝の回収率100%以上（狙い目）。
      <span className="font-medium text-amber-200/80">琥珀色</span>
      は単勝回収率60%未満です。
    </p>
  )
}

function PeriodNote({ from, to, truncated }: { from: string; to: string; truncated: boolean }) {
  return (
    <p className="text-[12px] leading-5 text-muted-foreground">
      {slashDate(from)} 〜 {slashDate(to)} の確定成績
      {truncated ? "。出走数が多いため直近分を優先して集計しています。" : "。"}
    </p>
  )
}

function Hero({ summary }: { summary: Summary }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[
        { label: "勝率", node: <RateNum value={summary.winRate} starts={summary.starts} /> },
        { label: "複勝率", node: <RateNum value={summary.showRate} starts={summary.starts} /> },
        { label: "単勝回収", node: <RoiNum value={summary.winRoi} starts={summary.starts} kind="win" size="hero" /> },
        { label: "複勝回収", node: <RoiNum value={summary.placeRoi} starts={summary.starts} kind="place" size="hero" /> },
      ].map((item) => (
        <div key={item.label} className="rounded-2xl bg-[#10241C] px-3 py-3 text-center ring-1 ring-foreground/10">
          <p className="text-[11px] font-medium tracking-wide text-muted-foreground">{item.label}</p>
          <p className="mt-2 text-lg leading-none font-semibold">{item.node}</p>
        </div>
      ))}
    </div>
  )
}

function BiasColumn({
  title,
  empty,
  items,
  tone,
}: {
  title: string
  empty: string
  items: BiasItem[]
  tone: "buy" | "fade"
}) {
  const buy = tone === "buy"
  return (
    <section
      className={cn(
        "rounded-2xl p-3 ring-1 sm:p-4",
        buy ? "bg-emerald-950/40 ring-emerald-400/40" : "bg-amber-950/30 ring-amber-300/35"
      )}
    >
      <h3 className={cn("text-sm font-bold tracking-wide", buy ? "text-emerald-200" : "text-amber-100")}>{title}</h3>
      {items.length === 0 ? (
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li key={`${item.axis}-${item.label}`} className="flex items-center justify-between gap-3 rounded-xl bg-[#0C1A14] px-3 py-3">
              <div className="min-w-0">
                <p className={cn("text-[11px] font-bold", buy ? "text-emerald-300/90" : "text-amber-200/80")}>{item.axis}</p>
                <p className="truncate text-base font-bold text-foreground">{item.label}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {item.summary.starts}走 · {recordLabel(item.summary)}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[10px] text-muted-foreground">単勝</p>
                <RoiNum value={item.summary.winRoi} starts={item.summary.starts} kind="win" size="card" />
                <p className="mt-1 text-[10px] text-muted-foreground">複勝</p>
                <RoiNum value={item.summary.placeRoi} starts={item.summary.starts} kind="place" size="card" />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function BiasBoard({ buys, fades, minStarts }: { buys: BiasItem[]; fades: BiasItem[]; minStarts: number }) {
  return (
    <div className="space-y-2">
      <div className="grid gap-3 lg:grid-cols-2">
        <BiasColumn title="狙い目（買い条件）" empty="回収率100%以上の条件は、この期間にはありません。" items={buys} tone="buy" />
        <BiasColumn title="注意（消し条件）" empty="単勝も複勝も低い条件は、この期間にはありません。" items={fades} tone="fade" />
      </div>
      <p className="text-[11px] leading-5 text-muted-foreground">出走{minStarts}未満の条件は、数字が振れやすいので一覧から外しています。</p>
    </div>
  )
}

function StatTable({ title, lines, head }: { title: string; lines: StatLine[]; head: string }) {
  return (
    <section className="rounded-2xl bg-card p-3 ring-1 ring-foreground/8 sm:p-4">
      <h3 className="font-heading text-base tracking-wide text-[#F7F4EA]">{title}</h3>
      <div className="mt-3 max-h-[70vh] overflow-auto">
        <table className="w-full min-w-[42rem] border-separate border-spacing-0 text-left text-[13px]">
          <thead>
            <tr className="text-[11px] tracking-wide text-muted-foreground">
              <th className="sticky top-0 left-0 z-30 min-w-[6.5rem] bg-[#163028] px-3 py-2.5 text-left shadow-[4px_0_8px_rgb(0_0_0/0.18)]">{head}</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">出走</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">着度数</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">勝率</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">連対率</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">複勝率</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">単勝回収</th>
              <th className="sticky top-0 z-20 bg-[#163028] px-3 py-2.5 text-right">複勝回収</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const tone = rowTone(line.summary)
              return (
                <tr key={line.key} className={tone.row}>
                  <th className={cn("sticky left-0 z-10 px-3 py-2.5 text-left font-semibold shadow-[4px_0_8px_rgb(0_0_0/0.18)]", tone.sticky)}>
                    {line.label}
                  </th>
                  <td className="px-3 py-2.5 text-right tabular-nums">{line.summary.starts > 0 ? line.summary.starts : "—"}</td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-muted-foreground">
                    {line.summary.starts > 0 ? recordLabel(line.summary) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <RateNum value={line.summary.winRate} starts={line.summary.starts} />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <RateNum value={line.summary.exactaRate} starts={line.summary.starts} />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <RateNum value={line.summary.showRate} starts={line.summary.starts} />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <RoiNum value={line.summary.winRoi} starts={line.summary.starts} kind="win" />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <RoiNum value={line.summary.placeRoi} starts={line.summary.starts} kind="place" />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function listedCourse(course: { venue: string; surface: string; distance: number }) {
  return (
    isKnownVenue(course.venue) &&
    (course.surface === "芝" || course.surface === "ダート" || course.surface === "障害") &&
    course.distance >= 1000 &&
    course.distance <= 3600
  )
}

function surfaceChip(surface: string, selected: boolean) {
  if (surface === "ダート") {
    return selected
      ? "bg-orange-700 text-orange-50 ring-2 ring-[#F3E2A8]"
      : "bg-orange-950/80 text-orange-50 ring-1 ring-orange-300/55"
  }
  if (surface === "障害") {
    return selected
      ? "bg-stone-500 text-stone-950 ring-2 ring-[#F3E2A8]"
      : "bg-stone-800 text-stone-100 ring-1 ring-stone-400/50"
  }
  return selected
    ? "bg-emerald-600 text-emerald-50 ring-2 ring-[#F3E2A8]"
    : "bg-emerald-950/80 text-emerald-50 ring-1 ring-emerald-300/50"
}

function CourseChips({
  courses,
  selected,
  onSelect,
}: {
  courses: CourseSlice[]
  selected: string
  onSelect: (key: string) => void
}) {
  return (
    <div className="sticky top-11 z-30 -mx-1 bg-[#07140F]/95 px-1 py-2 backdrop-blur-sm">
      <div className="flex gap-2 overflow-x-auto pb-1" aria-label="コースを切り替える">
        <button
          type="button"
          aria-pressed={selected === ""}
          onClick={() => onSelect("")}
          className={cn(
            "sticky left-0 z-10 shrink-0 rounded-full px-3 py-2 text-sm font-bold",
            selected === "" ? "bg-[#F3E2A8] text-[#1C1408]" : "bg-[#10241C] text-[#F3E2A8] ring-1 ring-[#C4A15A]/50"
          )}
        >
          全コース（通算）
        </button>
        {courses.map((course) => {
          const on = selected === course.key
          return (
            <button
              key={course.key}
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(course.key)}
              className={cn("shrink-0 rounded-full px-3 py-2 text-sm font-bold", surfaceChip(course.surface, on))}
            >
              {courseLabel(course.venue, course.surface, course.distance)}
              <span className="ml-1.5 text-[11px] font-medium opacity-80"> {course.summary.starts}走</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function SpeedRankBlock({ lines, ready }: { lines: StatLine[]; ready: boolean }) {
  if (!ready) {
    return (
      <section className="rounded-2xl bg-card p-3 ring-1 ring-foreground/8 sm:p-4">
        <h3 className="font-heading text-base tracking-wide text-[#F7F4EA]">スピード指数（近走指数）順位別</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          今回は近走指数の順位を集計できませんでした。枠順・脚質・人気などの成績はそのまま表示しています。
        </p>
      </section>
    )
  }
  const covered = lines.reduce((sum, line) => sum + line.summary.starts, 0)
  return (
    <div className="space-y-2">
      <StatTable title="スピード指数（近走指数）順位別" head="指数順位" lines={lines} />
      <p className="text-[12px] leading-5 text-[#C9D2CB]">
        各レースの出走メンバーを、前走スピード指数が高い順に並べた順位です。同じ指数は同じ順位にしています。前走のタイムが残っておらず指数を出せない馬は含みません
        {covered > 0 ? `（対象 ${covered}走）` : ""}。
        <span className="font-bold text-emerald-300">緑</span>
        は単勝、<span className="font-bold text-sky-300">青</span>
        は複勝の回収率100%以上です。
      </p>
    </div>
  )
}

function FormTables({ prevFinishes, weightDiffs }: { prevFinishes: StatLine[]; weightDiffs: StatLine[] }) {
  return (
    <div className="space-y-2">
      <StatTable title="前走着順別" head="前走着順" lines={prevFinishes} />
      <StatTable title="馬体重増減別" head="馬体重" lines={weightDiffs} />
      <p className="text-[12px] leading-5 text-muted-foreground">
        前走が無い馬は前走着順に含みません。馬体重の -9kg、-3kg、+3kg、+9kg は5区分のあいだなので、この表には入れていません。
      </p>
    </div>
  )
}

function sliceView(slice: {
  summary: Summary
  buys: BiasItem[]
  fades: BiasItem[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks?: StatLine[]
  rotations?: StatLine[]
  distanceChanges?: StatLine[]
  years?: StatLine[]
  venues?: StatLine[]
  distances?: StatLine[]
  minStarts: number
}) {
  return (
    <div className="space-y-4">
      <Hero summary={slice.summary} />
      <p className="text-[12px] leading-5 text-muted-foreground">
        {slice.summary.starts}走 · 着度数 {slice.summary.starts > 0 ? recordLabel(slice.summary) : "—"} · 連対率{" "}
        <RateNum value={slice.summary.exactaRate} starts={slice.summary.starts} />
      </p>
      <BiasBoard buys={slice.buys} fades={slice.fades} minStarts={slice.minStarts} />
      <SpeedRankBlock lines={slice.speedRanks} ready={slice.speedRankReady} />
      <FormTables prevFinishes={slice.prevFinishes} weightDiffs={slice.weightDiffs} />
      {slice.rideStreaks ? <StatTable title="乗り替わり・継続騎乗別" head="騎乗区分" lines={slice.rideStreaks} /> : null}
      {slice.rotations ? <StatTable title="ローテーション別" head="ローテ" lines={slice.rotations} /> : null}
      {slice.distanceChanges ? <StatTable title="距離変更別" head="距離変更" lines={slice.distanceChanges} /> : null}
      {slice.years ? <StatTable title="年別成績" head="年" lines={slice.years} /> : null}
      {slice.years ? <StatTable title="人気別" head="人気" lines={slice.popularities} /> : <StatTable title="枠順別" head="枠" lines={slice.gates} />}
      {slice.years ? <StatTable title="枠順別" head="枠" lines={slice.gates} /> : <StatTable title="脚質別" head="脚質" lines={slice.styles} />}
      {slice.years ? <StatTable title="脚質別" head="脚質" lines={slice.styles} /> : <StatTable title="人気別" head="人気" lines={slice.popularities} />}
      {slice.venues ? <StatTable title="競馬場別" head="競馬場" lines={slice.venues} /> : null}
      {slice.distances ? <StatTable title="距離別" head="距離" lines={slice.distances} /> : null}
    </div>
  )
}

export function LabSwitch({ value, onChange }: { value: LabTab; onChange: (value: LabTab) => void }) {
  const tabs: { id: LabTab; label: string; short: string }[] = [
    { id: "jockey", label: "騎手別データ", short: "騎手別" },
    { id: "course", label: "コース別データ", short: "コース別" },
  ]
  return (
    <div id="lab-switch" className="scroll-mt-14 space-y-2">
      <div role="tablist" aria-label="データラボ" className="grid grid-cols-2 gap-1.5">
        {tabs.map((tab) => {
          const selected = value === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onChange(tab.id)}
              className={cn(
                "min-h-11 rounded-full px-2 text-sm font-bold",
                selected ? "bg-[#F3E2A8] text-[#1C1408]" : "bg-[#10241C] text-[#F7F4EA] ring-1 ring-[#C4A15A]/40"
              )}
            >
              <span className="sm:hidden">{tab.short}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          )
        })}
      </div>
      <Legend />
    </div>
  )
}

function BackToCard({ onClick }: { onClick?: () => void }) {
  if (!onClick) return null
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-10 items-center rounded-full border border-[#C4A15A]/50 bg-[#0E1C16] px-3.5 text-xs font-medium text-[#F7F4EA]"
    >
      ← 出走表に戻る
    </button>
  )
}

export function JockeyLab({
  name,
  courseKey,
  onName,
  onCourse,
  onBackToCard,
}: {
  name: string
  courseKey: string
  onName: (name: string) => void
  onCourse: (key: string) => void
  onBackToCard?: () => void
}) {
  const [names, setNames] = useState<NameCount[]>([])
  const [namesLoaded, setNamesLoaded] = useState(false)
  const [namesLoading, setNamesLoading] = useState(false)
  const [namesError, setNamesError] = useState("")
  const [state, setState] = useState<{
    key: string
    report: JockeyReport | null
    error: string
  }>({ key: "", report: null, error: "" })

  function ensureNamesLoaded() {
    if (namesLoaded || namesLoading) return
    setNamesLoading(true)
    setNamesError("")
    cachedJson<{ jockeys?: NameCount[]; error?: string }>("/api/search?part=names&scope=jockeys")
      .then((data) => {
        setNames(Array.isArray(data.jockeys) ? data.jockeys : [])
        if (data.error) setNamesError(data.error)
        setNamesLoaded(true)
      })
      .catch((reason: unknown) => {
        setNamesError(reason instanceof Error ? reason.message : "騎手名簿を取得できませんでした。")
      })
      .finally(() => {
        setNamesLoading(false)
      })
  }

  useEffect(() => {
    if (!name) return
    let cancel = false
    const requested = name
    cachedJson<{ report?: JockeyReport; error?: string }>(`/api/profile?kind=jockey&name=${encodeURIComponent(requested)}`)
      .then((data) => {
        if (cancel) return
        if (!data.report) {
          setState({ key: requested, report: null, error: data.error || "騎手成績を取得できませんでした。" })
          return
        }
        setState({ key: requested, report: data.report, error: "" })
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setState({
            key: requested,
            report: null,
            error: reason instanceof Error ? reason.message : "騎手成績を取得できませんでした。",
          })
        }
      })
    return () => {
      cancel = true
    }
  }, [name])

  const settled = Boolean(name) && state.key === name
  const loading = Boolean(name) && !settled
  const ready = settled ? state.report : null
  const error = settled ? state.error : ""

  const selected = ready?.courses.find((course) => course.key === courseKey && listedCourse(course)) ?? null

  return (
    <section aria-label="騎手別データ" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-xl tracking-wide text-[#F7F4EA]">{name || "騎手別データ"}</h2>
          <p className="mt-1 text-[12px] leading-5 text-muted-foreground">騎乗したコースをタップすると、そのコースだけの枠・脚質・人気に切り替わります。</p>
        </div>
        <BackToCard onClick={onBackToCard} />
      </div>
      <NameSuggest
        field="jockeys"
        label="騎手"
        placeholder="騎手名"
        stats={names}
        include={name ? [name] : []}
        excluded={[]}
        loading={namesLoading}
        onOpen={ensureNamesLoaded}
        onPick={(next) => {
          if (next !== name) onName(next)
        }}
      />
      {namesError ? <p className="text-sm text-amber-200">{namesError}</p> : null}
      {!name ? <p className="rounded-2xl bg-card px-4 py-6 text-center text-sm text-muted-foreground ring-1 ring-foreground/8">騎手を選ぶと、過去5年の通算とコース別の回収率を表示します。</p> : null}
      {loading ? (
        <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-card px-4 py-8 text-center text-sm text-muted-foreground ring-1 ring-foreground/8">
          <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#C4A15A]/30 border-t-[#F3E2A8]" />
          <span>過去5年の騎乗成績を読み込み中…</span>
        </div>
      ) : null}
      {error ? <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive ring-1 ring-destructive/20">{error}</p> : null}
      {ready && !loading ? (
        ready.summary.starts === 0 ? (
          <p className="rounded-2xl bg-card px-4 py-8 text-center text-sm text-muted-foreground ring-1 ring-foreground/8">この期間の騎乗データはありません。</p>
        ) : (
          <>
            <PeriodNote from={ready.from} to={ready.to} truncated={ready.truncated} />
            <CourseChips courses={ready.courses.filter(listedCourse)} selected={selected && listedCourse(selected) ? selected.key : ""} onSelect={onCourse} />
            {selected ? (
              <div className="space-y-3">
                <h3 className="text-lg font-bold text-foreground">{courseLabel(selected.venue, selected.surface, selected.distance)} に限定</h3>
                {sliceView({
                  ...selected,
                  buys: selected.buys.filter((item) => item.axis !== "騎手"),
                  fades: selected.fades.filter((item) => item.axis !== "騎手"),
                  speedRankReady: ready.speedRankReady,
                  minStarts: 8,
                })}
              </div>
            ) : (
              sliceView({
                ...ready,
                buys: ready.buys.filter((item) => item.axis !== "騎手"),
                fades: ready.fades.filter((item) => item.axis !== "騎手"),
                venues: ready.venues.filter((line) => isKnownVenue(line.key)),
                distances: ready.distances.filter((line) => {
                  const [surface, distanceText] = line.key.split("|")
                  const distance = Number(distanceText)
                  return (surface === "芝" || surface === "ダート" || surface === "障害") && distance >= 1000 && distance <= 3600
                }),
                minStarts: 20,
              })
            )}
          </>
        )
      ) : null}
    </section>
  )
}

function CourseButtons({ surface, distances, onPick }: { surface: "芝" | "ダート"; distances: number[]; onPick: (distance: number) => void }) {
  const dirt = surface === "ダート"
  return (
    <div className="grid grid-cols-3 gap-2">
      {distances.map((distance) => (
        <button
          key={distance}
          type="button"
          onClick={() => onPick(distance)}
          className={cn(
            "min-h-12 rounded-xl text-sm font-bold active:translate-y-px",
            dirt
              ? "bg-orange-950/80 text-orange-50 ring-1 ring-orange-300/55"
              : "bg-emerald-950/80 text-emerald-50 ring-1 ring-emerald-300/50"
          )}
        >
          {surfaceShort(surface)}
          {distance}
        </button>
      ))}
    </div>
  )
}

export function CourseLab({
  course,
  onCourse,
  onBackToCard,
}: {
  course: CourseTarget | null
  onCourse: (course: CourseTarget | null) => void
  onBackToCard?: () => void
}) {
  const [state, setState] = useState<{
    key: string
    report: CourseReport | null
    error: string
  }>({ key: "", report: null, error: "" })
  const requestKey = course ? `${course.venue}|${course.surface}|${course.distance}` : ""

  useEffect(() => {
    if (!requestKey) return
    const [venue, surface, distanceText] = requestKey.split("|")
    const requested = requestKey
    let cancel = false
    const params = new URLSearchParams({
      kind: "course",
      venue,
      surface,
      distance: distanceText,
    })
    cachedJson<{ report?: CourseReport; error?: string }>(`/api/profile?${params.toString()}`)
      .then((data) => {
        if (cancel) return
        if (!data.report) {
          setState({ key: requested, report: null, error: data.error || "コース成績を取得できませんでした。" })
          return
        }
        setState({ key: requested, report: data.report, error: "" })
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setState({
            key: requested,
            report: null,
            error: reason instanceof Error ? reason.message : "コース成績を取得できませんでした。",
          })
        }
      })
    return () => {
      cancel = true
    }
  }, [requestKey])

  const settled = Boolean(requestKey) && state.key === requestKey
  const loading = Boolean(requestKey) && !settled
  const ready = settled ? state.report : null
  const error = settled ? state.error : ""

  if (!course) {
    return (
      <section aria-label="競馬場コース別データ" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-xl tracking-wide text-[#F7F4EA]">競馬場コース別データ</h2>
            <p className="mt-1 text-[12px] leading-5 text-muted-foreground">芝は緑、ダートはオレンジです。コースをタップすると過去5年の傾向を開きます。</p>
          </div>
          <BackToCard onClick={onBackToCard} />
        </div>
        <div className="space-y-3">
          {COURSE_CATALOG.map((item) => (
            <section key={item.venue} className="rounded-2xl bg-card p-3 ring-1 ring-foreground/8 sm:p-4">
              <h3 className="flex items-center gap-2 font-heading text-lg text-[#F7F4EA]">
                <span aria-hidden className="h-5 w-1 rounded-full bg-[#C4A15A]" />
                {item.venue}
              </h3>
              <p className="mt-3 text-[11px] font-bold tracking-[0.14em] text-emerald-300">芝</p>
              <div className="mt-2">
                <CourseButtons
                  surface="芝"
                  distances={item.turf}
                  onPick={(distance) => {
                    onCourse({ venue: item.venue, surface: "芝", distance })
                    document.getElementById("lab-switch")?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }}
                />
              </div>
              <p className="mt-4 text-[11px] font-bold tracking-[0.14em] text-orange-300">ダート</p>
              <div className="mt-2">
                <CourseButtons
                  surface="ダート"
                  distances={item.dirt}
                  onPick={(distance) => {
                    onCourse({ venue: item.venue, surface: "ダート", distance })
                    document.getElementById("lab-switch")?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }}
                />
              </div>
            </section>
          ))}
        </div>
      </section>
    )
  }

  const banner =
    course.surface === "ダート"
      ? "bg-orange-950/70 text-orange-50 ring-orange-300/40"
      : course.surface === "芝"
        ? "bg-emerald-950/70 text-emerald-50 ring-emerald-300/40"
        : "bg-stone-800 text-stone-50 ring-stone-400/40"

  return (
    <section aria-label="コース詳細" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onCourse(null)}
          className="inline-flex min-h-10 items-center rounded-full border border-[#C4A15A]/50 bg-[#0E1C16] px-3.5 text-xs font-medium text-[#F7F4EA]"
        >
          ← コース一覧
        </button>
        <BackToCard onClick={onBackToCard} />
      </div>
      <div className={cn("rounded-2xl px-4 py-4 ring-1", banner)}>
        <p className="text-[11px] font-bold tracking-[0.14em] opacity-80">過去5年</p>
        <h2 className="mt-1 font-heading text-2xl">
          {course.venue} {surfaceShort(course.surface)}
          {course.distance}m
        </h2>
      </div>
      {loading ? (
        <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-card px-4 py-8 text-center text-sm text-muted-foreground ring-1 ring-foreground/8">
          <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#C4A15A]/30 border-t-[#F3E2A8]" />
          <span>コース成績を読み込み中…</span>
        </div>
      ) : null}
      {error ? <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive ring-1 ring-destructive/20">{error}</p> : null}
      {ready && !loading ? (
        ready.summary.starts === 0 ? (
          <p className="rounded-2xl bg-card px-4 py-8 text-center text-sm text-muted-foreground ring-1 ring-foreground/8">この期間の出走データはありません。</p>
        ) : (
          <div className="space-y-4">
            <PeriodNote from={ready.from} to={ready.to} truncated={ready.truncated} />
            <Hero summary={ready.summary} />
            <p className="text-[12px] leading-5 text-muted-foreground">
              {ready.summary.starts}走 · 着度数 {recordLabel(ready.summary)} · 連対率 <RateNum value={ready.summary.exactaRate} starts={ready.summary.starts} />
            </p>
            <BiasBoard buys={ready.buys} fades={ready.fades} minStarts={30} />
            <SpeedRankBlock lines={ready.speedRanks} ready={ready.speedRankReady} />
            <FormTables prevFinishes={ready.prevFinishes} weightDiffs={ready.weightDiffs} />
            <StatTable title="乗り替わり・継続騎乗別" head="騎乗区分" lines={ready.rideStreaks} />
            <StatTable title="ローテーション別" head="ローテ" lines={ready.rotations} />
            <StatTable title="距離変更別" head="距離変更" lines={ready.distanceChanges} />
            <StatTable title="年別成績" head="年" lines={ready.years} />
            <StatTable title="枠順別" head="枠" lines={ready.gates} />
            <StatTable title="脚質別" head="脚質" lines={ready.styles} />
            <StatTable title="人気別" head="人気" lines={ready.popularities} />
            <StatTable title="クラス別" head="クラス" lines={ready.classes} />
            <StatTable title="騎手別（騎乗数上位15名）" head="騎手" lines={ready.jockeys} />
            <StatTable title="種牡馬別（出走数上位15頭）" head="種牡馬" lines={ready.sires} />
          </div>
        )
      ) : null}
    </section>
  )
}

export type { CourseTarget }
