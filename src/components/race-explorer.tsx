"use client"

import { Children, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { filtersFromSearch, filtersToQuery } from "@/lib/conditions"
import { boardTargetFromLocation } from "@/lib/share"
import { cachedJson } from "@/lib/client-cache"
import { downloadRaceCsv, downloadRankingCsv } from "@/lib/csv"
import type { NameCount } from "@/lib/name-rank"
import { GRADED_RACE_NAMES } from "@/lib/stakes"
import { withStakesConditions, type StakesProfile } from "@/lib/stakes-conditions"
import { NameSuggest } from "@/components/name-suggest"
import { CardBoard } from "@/components/card-board"
import { fetchRaceComments, type RaceComment } from "@/components/race-board"
import { ExpectancySpotlight } from "@/components/expectancy-ten"
import { actionButtonClass } from "@/components/chrome"
import { AccentTitle, ScrollHint } from "@/components/section-mark"
import { SiteFooter } from "@/components/site-guide"
import { SiteMenu } from "@/components/site-menu"
import { RoiChart } from "@/components/roi-chart"
import {
  directionLabel,
  isLowRecovery,
  loopLabel,
  recordLabel,
  sortBreakdown,
  type BreakdownKind,
  type BreakdownRow,
  type SortKey,
  type Summary,
} from "@/lib/stats"
import {
  DISTANCE_PRESETS,
  EMPTY_FILTERS,
  RACE_CLASSES,
  SEXES,
  TRACK_CONDITIONS,
  VENUES,
  totalFilterCount,
  toggleChip,
  type ChipFilters,
  type DataWindow,
  type Filters,
  type PickMode,
  type RaceClass,
  type RaceEntry,
} from "@/lib/types"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo, windowCaption } from "@/lib/window"
import { cn } from "@/lib/utils"

const CLASS_LABEL: Record<RaceClass, string> = {
  新馬: "新馬",
  未勝利: "未勝利",
  "1勝": "1勝",
  "2勝": "2勝",
  "3勝": "3勝",
  OP: "OP・L",
  重賞: "重賞",
}

function PlateArrow({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 10 12" aria-hidden className="inline-block h-[0.85em] w-[0.7em] fill-current">
      <path d={direction === "right" ? "M1.2 0.6 L8.8 6 L1.2 11.4 Z" : "M8.8 0.6 L1.2 6 L8.8 11.4 Z"} />
    </svg>
  )
}

const PERIODS: { id: DataWindow; label: string }[] = [
  { id: "standard", label: "標準" },
  { id: "3", label: "直近3年" },
  { id: "1", label: "直近1年" },
  { id: "all", label: "5年" },
]

let historyPop = 0

function subscribeUrl(onChange: () => void) {
  const onPop = () => {
    historyPop += 1
    onChange()
  }
  window.addEventListener("popstate", onPop)
  return () => window.removeEventListener("popstate", onPop)
}

function readUrlSearch() {
  return window.location.search
}

/** `tab=comments` のときだけ race id。それ以外は null。 */
function readCommentsRaceId() {
  const params = new URLSearchParams(window.location.search)
  if (params.get("tab") !== "comments") return null
  return params.get("race") ?? ""
}

function readHistoryPop() {
  return historyPop
}

const RANK_TABS: { id: BreakdownKind; label: string; lines: readonly string[] }[] = [
  { id: "course", label: "コース・距離別", lines: ["コース・", "距離別"] },
  { id: "pedigree", label: "種牡馬・系統別", lines: ["種牡馬・", "系統別"] },
  { id: "connections", label: "騎手・厩舎別", lines: ["騎手・", "厩舎別"] },
  { id: "style", label: "枠番・脚質別", lines: ["枠番・", "脚質別"] },
  { id: "popularity", label: "人気別", lines: ["人気別"] },
]

const RANK_COLUMNS: { key: SortKey; label: string; mobile: readonly string[]; wide?: boolean }[] = [
  { key: "winRoi", label: "単勝回収", mobile: ["単勝", "回収"] },
  { key: "placeRoi", label: "複勝回収", mobile: ["複勝", "回収"] },
  { key: "winRate", label: "勝率", mobile: ["勝率"] },
  { key: "showRate", label: "複勝率", mobile: ["複勝率"] },
  { key: "starts", label: "出走数", mobile: ["出走数"] },
  { key: "exactaRate", label: "連対率", mobile: ["連対率"], wide: true },
]

type ActiveChip = {
  id: string
  label: string
  tone: "include" | "exclude"
  clear: Partial<Filters>
}

type FilterContextValue = {
  filters: Filters
  pickMode: PickMode
  pick: <K extends keyof ChipFilters>(key: K, value: ChipFilters[K][number]) => void
}

const FilterContext = createContext<FilterContextValue | null>(null)

function chipsFromList<T extends string | number>(
  idPrefix: string,
  values: readonly T[],
  label: (value: T) => string,
  apply: (next: T[]) => Partial<Filters>,
  tone: "include" | "exclude"
): ActiveChip[] {
  return values.map((value) => ({
    id: `${idPrefix}-${String(value)}`,
    label: label(value),
    tone,
    clear: apply(values.filter((item) => item !== value) as T[]),
  }))
}

function rangeChip(
  id: string,
  label: string,
  clear: Partial<Filters>,
  value: string
): ActiveChip[] {
  return value.trim() ? [{ id, label, tone: "include", clear }] : []
}

function activeChips(filters: Filters): ActiveChip[] {
  const excludeOf = <K extends keyof ChipFilters>(key: K, next: ChipFilters[K]): Partial<Filters> => ({
    exclude: { ...filters.exclude, [key]: next },
  })
  return [
    ...chipsFromList("venue", filters.venues, (value) => value, (venues) => ({ venues }), "include"),
    ...chipsFromList("surface", filters.surfaces, (value) => value, (surfaces) => ({ surfaces }), "include"),
    ...chipsFromList("band", filters.bands, (value) => value, (bands) => ({ bands }), "include"),
    ...chipsFromList(
      "distance",
      filters.distances,
      (value) => `${value}m`,
      (distances) => ({ distances }),
      "include"
    ),
    ...chipsFromList(
      "direction",
      filters.directions,
      (value) => directionLabel(value),
      (directions) => ({ directions }),
      "include"
    ),
    ...chipsFromList("loop", filters.loops, (value) => loopLabel(value), (loops) => ({ loops }), "include"),
    ...chipsFromList(
      "code",
      filters.courseCodes,
      (value) => `コース${value}`,
      (courseCodes) => ({ courseCodes }),
      "include"
    ),
    ...chipsFromList(
      "condition",
      filters.conditions,
      (value) => `馬場${value}`,
      (conditions) => ({ conditions }),
      "include"
    ),
    ...rangeChip("cmin", `クッション ${filters.cushionMin}〜`, { cushionMin: "" }, filters.cushionMin),
    ...rangeChip("cmax", `クッション 〜${filters.cushionMax}`, { cushionMax: "" }, filters.cushionMax),
    ...chipsFromList(
      "day",
      filters.meetingDays,
      (value) => `${value}日目`,
      (meetingDays) => ({ meetingDays }),
      "include"
    ),
    ...chipsFromList("class", filters.classes, (value) => CLASS_LABEL[value], (classes) => ({ classes }), "include"),
    ...chipsFromList("stakes", filters.stakesNames, (value) => `重賞 ${value}`, (stakesNames) => ({ stakesNames }), "include"),
    ...chipsFromList(
      "field",
      filters.fieldSizes,
      (value) => `${value}頭`,
      (fieldSizes) => ({ fieldSizes }),
      "include"
    ),
    ...chipsFromList("lap", filters.lapTypes, (value) => value, (lapTypes) => ({ lapTypes }), "include"),
    ...chipsFromList("pci", filters.pciBands, (value) => `PCI ${value}`, (pciBands) => ({ pciBands }), "include"),
    ...chipsFromList("rpci", filters.rpciBands, (value) => `RPCI ${value}`, (rpciBands) => ({ rpciBands }), "include"),
    ...chipsFromList(
      "style",
      filters.runningStyles,
      (value) => value,
      (runningStyles) => ({ runningStyles }),
      "include"
    ),
    ...chipsFromList("gate", filters.gates, (value) => `${value}枠`, (gates) => ({ gates }), "include"),
    ...rangeChip("f3min", `前半3F ${filters.first3fMin}〜`, { first3fMin: "" }, filters.first3fMin),
    ...rangeChip("f3max", `前半3F 〜${filters.first3fMax}`, { first3fMax: "" }, filters.first3fMax),
    ...rangeChip("l3min", `上がり3F ${filters.last3fMin}〜`, { last3fMin: "" }, filters.last3fMin),
    ...rangeChip("l3max", `上がり3F 〜${filters.last3fMax}`, { last3fMax: "" }, filters.last3fMax),
    ...chipsFromList("sire", filters.sires, (value) => `父 ${value}`, (sires) => ({ sires }), "include"),
    ...chipsFromList(
      "bms",
      filters.broodmareSires,
      (value) => `母父 ${value}`,
      (broodmareSires) => ({ broodmareSires }),
      "include"
    ),
    ...chipsFromList(
      "line",
      filters.sireLines,
      (value) => `父系 ${value}`,
      (sireLines) => ({ sireLines }),
      "include"
    ),
    ...chipsFromList(
      "bmsLine",
      filters.broodmareSireLines,
      (value) => `母父系 ${value}`,
      (broodmareSireLines) => ({ broodmareSireLines }),
      "include"
    ),
    ...chipsFromList("farm", filters.farms, (value) => value, (farms) => ({ farms }), "include"),
    ...chipsFromList(
      "sex",
      filters.sexes,
      (value) => (value === "セン" ? "セン馬" : `${value}馬`),
      (sexes) => ({ sexes }),
      "include"
    ),
    ...chipsFromList("age", filters.ages, (value) => value, (ages) => ({ ages }), "include"),
    ...chipsFromList(
      "weight",
      filters.weightBands,
      (value) => value,
      (weightBands) => ({ weightBands }),
      "include"
    ),
    ...chipsFromList(
      "delta",
      filters.weightDeltas,
      (value) => `馬体${value}`,
      (weightDeltas) => ({ weightDeltas }),
      "include"
    ),
    ...chipsFromList(
      "prev",
      filters.prevFinishes,
      (value) => `前走${value}`,
      (prevFinishes) => ({ prevFinishes }),
      "include"
    ),
    ...chipsFromList(
      "margin",
      filters.prevMargins,
      (value) => value,
      (prevMargins) => ({ prevMargins }),
      "include"
    ),
    ...chipsFromList(
      "route",
      filters.distanceChanges,
      (value) => value,
      (distanceChanges) => ({ distanceChanges }),
      "include"
    ),
    ...chipsFromList("interval", filters.intervals, (value) => value, (intervals) => ({ intervals }), "include"),
    ...chipsFromList(
      "speed",
      filters.speedBands,
      (value) => `指数 ${value}`,
      (speedBands) => ({ speedBands }),
      "include"
    ),
    ...chipsFromList("jockey", filters.jockeys, (value) => value, (jockeys) => ({ jockeys }), "include"),
    ...chipsFromList(
      "change",
      filters.jockeyChanges,
      (value) => (value === "あり" ? "乗り替わりあり" : "継続騎乗"),
      (jockeyChanges) => ({ jockeyChanges }),
      "include"
    ),
    ...chipsFromList(
      "streak",
      filters.rideStreaks,
      (value) => value,
      (rideStreaks) => ({ rideStreaks }),
      "include"
    ),
    ...chipsFromList("trainer", filters.trainers, (value) => value, (trainers) => ({ trainers }), "include"),
    ...chipsFromList("center", filters.centers, (value) => value, (centers) => ({ centers }), "include"),
    ...chipsFromList(
      "owner",
      filters.owners,
      (value) => `馬主 ${value}`,
      (owners) => ({ owners }),
      "include"
    ),
    ...chipsFromList(
      "pop",
      filters.popularities,
      (value) => `${value}番人気`,
      (popularities) => ({ popularities }),
      "include"
    ),
    ...rangeChip("omin", `単勝 ${filters.oddsMin}倍〜`, { oddsMin: "" }, filters.oddsMin),
    ...rangeChip("omax", `単勝 〜${filters.oddsMax}倍`, { oddsMax: "" }, filters.oddsMax),
    ...chipsFromList(
      "x-venue",
      filters.exclude.venues,
      (value) => `${value}以外`,
      (venues) => excludeOf("venues", venues),
      "exclude"
    ),
    ...chipsFromList(
      "x-surface",
      filters.exclude.surfaces,
      (value) => `${value}以外`,
      (surfaces) => excludeOf("surfaces", surfaces),
      "exclude"
    ),
    ...chipsFromList(
      "x-band",
      filters.exclude.bands,
      (value) => `${value}以外`,
      (bands) => excludeOf("bands", bands),
      "exclude"
    ),
    ...chipsFromList(
      "x-distance",
      filters.exclude.distances,
      (value) => `${value}m以外`,
      (distances) => excludeOf("distances", distances),
      "exclude"
    ),
    ...chipsFromList(
      "x-direction",
      filters.exclude.directions,
      (value) => `${directionLabel(value)}以外`,
      (directions) => excludeOf("directions", directions),
      "exclude"
    ),
    ...chipsFromList(
      "x-loop",
      filters.exclude.loops,
      (value) => `${loopLabel(value)}以外`,
      (loops) => excludeOf("loops", loops),
      "exclude"
    ),
    ...chipsFromList(
      "x-code",
      filters.exclude.courseCodes,
      (value) => `コース${value}以外`,
      (courseCodes) => excludeOf("courseCodes", courseCodes),
      "exclude"
    ),
    ...chipsFromList(
      "x-condition",
      filters.exclude.conditions,
      (value) => `馬場${value}以外`,
      (conditions) => excludeOf("conditions", conditions),
      "exclude"
    ),
    ...chipsFromList(
      "x-day",
      filters.exclude.meetingDays,
      (value) => `${value}日目以外`,
      (meetingDays) => excludeOf("meetingDays", meetingDays),
      "exclude"
    ),
    ...chipsFromList(
      "x-class",
      filters.exclude.classes,
      (value) => `${CLASS_LABEL[value]}以外`,
      (classes) => excludeOf("classes", classes),
      "exclude"
    ),
    ...chipsFromList(
      "x-stakes",
      filters.exclude.stakesNames,
      (value) => `重賞 ${value}以外`,
      (stakesNames) => excludeOf("stakesNames", stakesNames),
      "exclude"
    ),
    ...chipsFromList(
      "x-field",
      filters.exclude.fieldSizes,
      (value) => `${value}頭以外`,
      (fieldSizes) => excludeOf("fieldSizes", fieldSizes),
      "exclude"
    ),
    ...chipsFromList(
      "x-lap",
      filters.exclude.lapTypes,
      (value) => `${value}以外`,
      (lapTypes) => excludeOf("lapTypes", lapTypes),
      "exclude"
    ),
    ...chipsFromList(
      "x-pci",
      filters.exclude.pciBands,
      (value) => `PCI ${value}以外`,
      (pciBands) => excludeOf("pciBands", pciBands),
      "exclude"
    ),
    ...chipsFromList(
      "x-rpci",
      filters.exclude.rpciBands,
      (value) => `RPCI ${value}以外`,
      (rpciBands) => excludeOf("rpciBands", rpciBands),
      "exclude"
    ),
    ...chipsFromList(
      "x-style",
      filters.exclude.runningStyles,
      (value) => `${value}以外`,
      (runningStyles) => excludeOf("runningStyles", runningStyles),
      "exclude"
    ),
    ...chipsFromList(
      "x-gate",
      filters.exclude.gates,
      (value) => `${value}枠以外`,
      (gates) => excludeOf("gates", gates),
      "exclude"
    ),
    ...chipsFromList(
      "x-sire",
      filters.exclude.sires,
      (value) => `父 ${value}以外`,
      (sires) => excludeOf("sires", sires),
      "exclude"
    ),
    ...chipsFromList(
      "x-bms",
      filters.exclude.broodmareSires,
      (value) => `母父 ${value}以外`,
      (broodmareSires) => excludeOf("broodmareSires", broodmareSires),
      "exclude"
    ),
    ...chipsFromList(
      "x-line",
      filters.exclude.sireLines,
      (value) => `父系 ${value}以外`,
      (sireLines) => excludeOf("sireLines", sireLines),
      "exclude"
    ),
    ...chipsFromList(
      "x-bmsLine",
      filters.exclude.broodmareSireLines,
      (value) => `母父系 ${value}以外`,
      (broodmareSireLines) => excludeOf("broodmareSireLines", broodmareSireLines),
      "exclude"
    ),
    ...chipsFromList(
      "x-farm",
      filters.exclude.farms,
      (value) => `${value}以外`,
      (farms) => excludeOf("farms", farms),
      "exclude"
    ),
    ...chipsFromList(
      "x-sex",
      filters.exclude.sexes,
      (value) => `${value === "セン" ? "セン馬" : `${value}馬`}以外`,
      (sexes) => excludeOf("sexes", sexes),
      "exclude"
    ),
    ...chipsFromList(
      "x-age",
      filters.exclude.ages,
      (value) => `${value}以外`,
      (ages) => excludeOf("ages", ages),
      "exclude"
    ),
    ...chipsFromList(
      "x-weight",
      filters.exclude.weightBands,
      (value) => `${value}以外`,
      (weightBands) => excludeOf("weightBands", weightBands),
      "exclude"
    ),
    ...chipsFromList(
      "x-delta",
      filters.exclude.weightDeltas,
      (value) => `馬体${value}以外`,
      (weightDeltas) => excludeOf("weightDeltas", weightDeltas),
      "exclude"
    ),
    ...chipsFromList(
      "x-prev",
      filters.exclude.prevFinishes,
      (value) => `前走${value}以外`,
      (prevFinishes) => excludeOf("prevFinishes", prevFinishes),
      "exclude"
    ),
    ...chipsFromList(
      "x-margin",
      filters.exclude.prevMargins,
      (value) => `${value}以外`,
      (prevMargins) => excludeOf("prevMargins", prevMargins),
      "exclude"
    ),
    ...chipsFromList(
      "x-route",
      filters.exclude.distanceChanges,
      (value) => `${value}以外`,
      (distanceChanges) => excludeOf("distanceChanges", distanceChanges),
      "exclude"
    ),
    ...chipsFromList(
      "x-interval",
      filters.exclude.intervals,
      (value) => `${value}以外`,
      (intervals) => excludeOf("intervals", intervals),
      "exclude"
    ),
    ...chipsFromList(
      "x-speed",
      filters.exclude.speedBands,
      (value) => `指数 ${value}以外`,
      (speedBands) => excludeOf("speedBands", speedBands),
      "exclude"
    ),
    ...chipsFromList(
      "x-jockey",
      filters.exclude.jockeys,
      (value) => `${value}以外`,
      (jockeys) => excludeOf("jockeys", jockeys),
      "exclude"
    ),
    ...chipsFromList(
      "x-change",
      filters.exclude.jockeyChanges,
      (value) => `${value === "あり" ? "乗り替わりあり" : "継続騎乗"}以外`,
      (jockeyChanges) => excludeOf("jockeyChanges", jockeyChanges),
      "exclude"
    ),
    ...chipsFromList(
      "x-streak",
      filters.exclude.rideStreaks,
      (value) => `${value}以外`,
      (rideStreaks) => excludeOf("rideStreaks", rideStreaks),
      "exclude"
    ),
    ...chipsFromList(
      "x-trainer",
      filters.exclude.trainers,
      (value) => `${value}以外`,
      (trainers) => excludeOf("trainers", trainers),
      "exclude"
    ),
    ...chipsFromList(
      "x-center",
      filters.exclude.centers,
      (value) => `${value}以外`,
      (centers) => excludeOf("centers", centers),
      "exclude"
    ),
    ...chipsFromList(
      "x-owner",
      filters.exclude.owners,
      (value) => `馬主 ${value}以外`,
      (owners) => excludeOf("owners", owners),
      "exclude"
    ),
    ...chipsFromList(
      "x-pop",
      filters.exclude.popularities,
      (value) => `${value}番人気以外`,
      (popularities) => excludeOf("popularities", popularities),
      "exclude"
    ),
  ]
}

function Chip({
  tone,
  pickMode,
  onClick,
  children,
  className,
}: {
  tone: "include" | "exclude" | "off"
  pickMode: PickMode
  onClick: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={tone !== "off"}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        tone === "exclude"
          ? "border-destructive bg-destructive text-white shadow-sm"
          : tone === "include"
            ? "border-primary bg-primary text-primary-foreground shadow-sm"
            : pickMode === "exclude"
              ? "border-border bg-card text-foreground hover:border-destructive/45 hover:bg-destructive/10"
              : "border-border bg-card text-foreground hover:border-[#C4A15A]/60 hover:bg-accent",
        className
      )}
    >
      {children}
    </button>
  )
}

function HorizontalChipScroller({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const count = Children.count(children)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 8)
    }
    update()
    el.addEventListener("scroll", update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    return () => {
      el.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [count])

  return (
    <div className={cn("relative min-w-0", className)}>
      <div
        ref={ref}
        className="chip-scroll flex touch-pan-x gap-1.5 overflow-x-auto overscroll-x-contain pr-1 pb-1.5"
      >
        {children}
      </div>
      {more ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-card via-card/75 to-transparent"
        />
      ) : null}
    </div>
  )
}

function ChoiceRow<K extends keyof ChipFilters>({
  field,
  options,
  format,
  layout = "wrap",
  searchable = false,
  searchLabel,
}: {
  field: K
  options: readonly ChipFilters[K][number][]
  format?: (value: ChipFilters[K][number]) => ReactNode
  layout?: "wrap" | "grid" | "scroll"
  searchable?: boolean
  searchLabel?: string
}) {
  const context = useContext(FilterContext)
  const [query, setQuery] = useState("")
  if (!context) return null
  const include = context.filters[field] as ChipFilters[K][number][]
  const excluded = context.filters.exclude[field] as ChipFilters[K][number][]
  const needle = query.trim()
  const shown = needle
    ? options.filter((option) => String(option).toLowerCase().includes(needle.toLowerCase()))
    : options
  return (
    <div className="space-y-2">
      {searchable ? (
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="名前で絞り込む"
          aria-label={searchLabel ?? "候補を検索"}
        />
      ) : null}
      {searchable && needle && shown.length === 0 ? (
        <p className="text-xs text-muted-foreground">該当する候補がありません</p>
      ) : null}
    {layout === "scroll" ? (
      <HorizontalChipScroller>
        {shown.map((option) => {
          const tone = excluded.includes(option) ? "exclude" : include.includes(option) ? "include" : "off"
          return (
            <Chip
              key={String(option)}
              tone={tone}
              pickMode={context.pickMode}
              onClick={() => context.pick(field, option)}
              className="shrink-0 whitespace-nowrap"
            >
              {format ? format(option) : option}
            </Chip>
          )
        })}
      </HorizontalChipScroller>
    ) : (
    <div
      className={
        layout === "grid"
          ? "grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-4 xl:grid-cols-6"
          : "flex flex-wrap gap-1.5"
      }
    >
      {shown.map((option) => {
        const tone = excluded.includes(option) ? "exclude" : include.includes(option) ? "include" : "off"
        return (
          <Chip
            key={String(option)}
            tone={tone}
            pickMode={context.pickMode}
            onClick={() => context.pick(field, option)}
            className={layout === "grid" ? "px-1 text-center" : undefined}
          >
            {format ? format(option) : option}
          </Chip>
        )
      })}
    </div>
    )}
    </div>
  )
}

function RankValue({ column, summary }: { column: SortKey; summary: Summary }) {
  if (column === "winRoi") return <Roi compact value={summary.winRoi} starts={summary.starts} />
  if (column === "placeRoi") return <Roi compact value={summary.placeRoi} starts={summary.starts} />
  if (column === "winRate") return <Rate compact value={summary.winRate} />
  if (column === "showRate") return <Rate compact value={summary.showRate} />
  if (column === "exactaRate") return <Rate compact value={summary.exactaRate} />
  return (
    <span className="text-[11px] leading-none tabular-nums sm:text-sm">
      {summary.starts}
      <span className="ml-1 hidden text-[11px] text-muted-foreground sm:inline">{recordLabel(summary)}</span>
    </span>
  )
}

function Rate({ value, compact = false }: { value: number; compact?: boolean }) {
  return <span className={cn("tabular-nums", compact && "text-[11px] leading-none sm:text-sm")}>{value.toFixed(1)}%</span>
}

function LowRoiBadge() {
  return (
    <span className="inline-flex rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] leading-none font-bold text-rose-700 ring-1 ring-rose-200">
      50%以下
    </span>
  )
}

function Roi({ value, large = false, compact = false, starts = 1 }: { value: number; large?: boolean; compact?: boolean; starts?: number }) {
  const low = starts >= 1 && value <= 50
  const hot = value > 100
  return (
    <span
      className={cn(
        "inline-flex items-baseline rounded-md tabular-nums",
        large
          ? cn(
              "bg-transparent px-0 text-6xl leading-none font-medium tracking-tight sm:text-7xl",
              low ? "text-rose-300" : hot ? "text-[#F3E2A8]" : "text-[#F7F4EA]"
            )
          : cn(
              compact ? "px-0.5 text-[11px] leading-none sm:px-1.5 sm:py-0.5 sm:text-sm" : "px-1.5 py-0.5 text-sm",
              low
                ? "bg-rose-50 font-bold text-rose-700"
                : hot
                  ? "bg-profit font-semibold text-profit-foreground ring-1 ring-[#d4b15a]"
                  : "font-semibold text-foreground"
            )
      )}
    >
      {value.toFixed(1)}
      <span className={cn("ml-0.5 font-medium", large ? "text-sm" : "text-[10px]")}>%</span>
    </span>
  )
}

function yen(value: number, ready: boolean) {
  if (!ready) return "—"
  return `${Math.round(value).toLocaleString("ja-JP")}円`
}

function oddsTimes(payoutYen: number, ready: boolean) {
  if (!ready) return "—"
  return `${(payoutYen / 100).toFixed(2)}倍`
}

const EMPTY_NAMES: { jockeys: NameCount[]; sires: NameCount[]; stakes: NameCount[] } = {
  jockeys: [],
  sires: [],
  stakes: [...GRADED_RACE_NAMES]
    .map((name) => ({ name, starts: 0, wins: 0 }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja")),
}

export function RaceExplorer({ loadError }: { loadError: string | null }) {
  const [asOf, setAsOf] = useState("")
  useEffect(() => {
    setAsOf(todayInTokyo())
  }, [])
  const urlSearch = useSyncExternalStore(subscribeUrl, readUrlSearch, () => null)
  const commentsRaceId = useSyncExternalStore(subscribeUrl, readCommentsRaceId, () => null)
  const historyMark = useSyncExternalStore(subscribeUrl, readHistoryPop, () => 0)
  const [draft, setDraft] = useState<Filters | null>(null)
  const [seenHistory, setSeenHistory] = useState(0)
  const [rank, setRank] = useState<BreakdownKind>("course")
  const [pickMode, setPickMode] = useState<PickMode>("include")
  const [sortKey, setSortKey] = useState<SortKey>("winRoi")
  const [rankingOpen, setRankingOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [listPage, setListPage] = useState(0)
  const [view, setView] = useState<"condition" | "racecard">("condition")
  const [boardFocus, setBoardFocus] = useState<string | null>(null)
  const [commentsFast, setCommentsFast] = useState(false)
  const [boardShown, setBoardShown] = useState(false)
  const [fastBoard, setFastBoard] = useState<{ race: UpcomingRace | null; comments: RaceComment[]; error: string } | null>(null)
  const [isTop10Open, setIsTop10Open] = useState(false)
  const [summary, setSummary] = useState<Summary>({
    starts: 0,
    wins: 0,
    seconds: 0,
    thirds: 0,
    outs: 0,
    winRate: 0,
    exactaRate: 0,
    showRate: 0,
    winRoi: 0,
    placeRoi: 0,
    avgWinPayout: 0,
    avgPlacePayout: 0,
  })
  const [lowRoiCount, setLowRoiCount] = useState(0)
  const [rankingRows, setRankingRows] = useState<BreakdownRow[]>([])
  const [raceRows, setRaceRows] = useState<RaceEntry[]>([])
  const [names, setNames] = useState(EMPTY_NAMES)
  const [namesLoading, setNamesLoading] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [rankingLoading, setRankingLoading] = useState(false)
  const [listLoading, setListLoading] = useState(false)
  const [cardBundle, setCardBundle] = useState<{
    entries: RaceEntry[]
    scoreEntries?: RaceEntry[]
    payouts: RacePayout[]
    races: UpcomingRace[]
    source: "database" | "sample"
  } | null>(null)
  const [spotlight, setSpotlight] = useState<{ entries: RaceEntry[]; races: UpcomingRace[] } | null>(null)
  const scrollIntent = useRef<"racecard" | "condition" | "top10" | "board" | null>(null)
  const stakesToken = useRef(0)
  if (historyMark !== seenHistory) {
    setSeenHistory(historyMark)
    if (historyMark !== 0) setDraft(null)
  }
  const filters = draft ?? (urlSearch === null ? null : filtersFromSearch(urlSearch)) ?? EMPTY_FILTERS
  if (commentsRaceId && !commentsFast) {
    setCommentsFast(true)
    setBoardFocus(commentsRaceId)
    setView("racecard")
    setIsTop10Open(false)
    setAsOf((current) => current || todayInTokyo())
  }
  const holdHeavy = commentsFast && !boardShown

  useLayoutEffect(() => {
    if (view === "racecard") document.getElementById("board-direct")?.remove()
  }, [view])

  useLayoutEffect(() => {
    if (!commentsRaceId) return
    let cancel = false
    const raceUrl = `/api/card?part=race&race=${encodeURIComponent(commentsRaceId)}`
    void Promise.all([
      cachedJson<{ race: UpcomingRace | null }>(raceUrl, "high").catch(() => ({ race: null })),
      fetchRaceComments(commentsRaceId),
    ]).then(([raceBody, commentBody]) => {
      if (cancel) return
      setFastBoard({ race: raceBody.race, comments: commentBody.comments, error: commentBody.error })
      setBoardShown(true)
    })
    return () => {
      cancel = true
    }
  }, [commentsRaceId])

  useLayoutEffect(() => {
    const intent = scrollIntent.current
    if (intent === "board" && view === "racecard") {
      scrollIntent.current = null
    }
    if (intent === "racecard" && view === "racecard") {
      scrollIntent.current = null
      document.getElementById("race-card-view")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
    if (intent === "condition" && view === "condition") {
      scrollIntent.current = null
      document.getElementById("condition-search")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
    if (intent === "top10" && isTop10Open) {
      scrollIntent.current = null
      document.getElementById("expectancy-spotlight")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }, [view, isTop10Open])

  function openRaceCard() {
    scrollIntent.current = "racecard"
    setAsOf((current) => current || todayInTokyo())
    setIsTop10Open(false)
    setView("racecard")
  }

  function openConditionSearch() {
    scrollIntent.current = "condition"
    setView("condition")
  }

  function toggleTop10() {
    setAsOf((current) => current || todayInTokyo())
    setIsTop10Open((open) => {
      if (!open) scrollIntent.current = "top10"
      return !open
    })
  }

  useEffect(() => {
    const target = boardTargetFromLocation(window.location.search, window.location.hash)
    if (target === null) return
    setBoardFocus(target)
    scrollIntent.current = "board"
    setAsOf((current) => current || todayInTokyo())
    setIsTop10Open(false)
    setView("racecard")
  }, [])

  useEffect(() => {
    if (urlSearch === null || draft === null) return
    const query = filtersToQuery(draft)
    const params = new URLSearchParams(query)
    const currentParams = new URLSearchParams(window.location.search)
    const race = currentParams.get("race")
    if (race) params.set("race", race)
    if (currentParams.get("view") === "card") params.set("view", "card")
    if (currentParams.get("tab") === "comments") params.set("tab", "comments")
    const hash = window.location.hash === "#race-board" || window.location.hash === "#comments" ? window.location.hash : ""
    const qs = params.toString()
    const next = `${window.location.pathname}${qs ? `?${qs}` : ""}${hash}`
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (current !== next) window.history.replaceState(null, "", next)
  }, [draft, urlSearch])

  const searching = totalFilterCount(filters) > 0
  const searchQuery = filtersToQuery(filters)
  const listKey = `${searchQuery}:${summary.starts}`
  const [seenListKey, setSeenListKey] = useState(listKey)
  if (seenListKey !== listKey) {
    setSeenListKey(listKey)
    setListPage(0)
  }
  const ranking = useMemo(() => sortBreakdown(rankingRows, sortKey), [rankingRows, sortKey])
  const applied = searching ? totalFilterCount(filters) : 0
  const chips = useMemo(() => activeChips(filters), [filters])

  useEffect(() => {
    if (holdHeavy) return
    if (!searching) {
      setSummary({
        starts: 0,
        wins: 0,
        seconds: 0,
        thirds: 0,
        outs: 0,
        winRate: 0,
        exactaRate: 0,
        showRate: 0,
        winRoi: 0,
        placeRoi: 0,
        avgWinPayout: 0,
        avgPlacePayout: 0,
      })
      setLowRoiCount(0)
      setRankingRows([])
      setRaceRows([])
      return
    }
    let cancel = false
    const rankQuery = rank
    cachedJson<{ summary: Summary; lowRoiCount: number; error?: string }>(
      `/api/search?part=summary&rank=${rankQuery}${searchQuery ? `&${searchQuery}` : ""}`
    )
      .then((data) => {
        if (cancel) return
        if (data.error) {
          setSearchError(data.error)
          return
        }
        setSummary(data.summary)
        setLowRoiCount(data.lowRoiCount)
        setSearchError(null)
      })
      .catch((error: unknown) => {
        if (!cancel) setSearchError(error instanceof Error ? error.message : "条件の集計を取得できませんでした。")
      })
    return () => {
      cancel = true
    }
  }, [boardShown, commentsFast, holdHeavy, rank, searchQuery, searching])

  useEffect(() => {
    if (holdHeavy) return
    if (!searching || !rankingOpen) return
    let cancel = false
    setRankingLoading(true)
    cachedJson<{ ranking: BreakdownRow[]; error?: string }>(
      `/api/search?part=ranking&rank=${rank}${searchQuery ? `&${searchQuery}` : ""}`
    )
      .then((data) => {
        if (cancel) return
        if (data.error) {
          setSearchError(data.error)
          return
        }
        setRankingRows(data.ranking)
      })
      .catch((error: unknown) => {
        if (!cancel) setSearchError(error instanceof Error ? error.message : "内訳ランキングを取得できませんでした。")
      })
      .finally(() => {
        if (!cancel) setRankingLoading(false)
      })
    return () => {
      cancel = true
    }
  }, [boardShown, commentsFast, holdHeavy, rank, rankingOpen, searchQuery, searching])

  useEffect(() => {
    if (holdHeavy) return
    if (!searching || !listOpen) return
    let cancel = false
    setListLoading(true)
    cachedJson<{ total: number; races: RaceEntry[]; error?: string }>(
      `/api/search?part=races${searchQuery ? `&${searchQuery}` : ""}`
    )
      .then((data) => {
        if (cancel) return
        if (data.error) {
          setSearchError(data.error)
          return
        }
        setRaceRows(data.races)
      })
      .catch((error: unknown) => {
        if (!cancel) setSearchError(error instanceof Error ? error.message : "該当レースを取得できませんでした。")
      })
      .finally(() => {
        if (!cancel) setListLoading(false)
      })
    return () => {
      cancel = true
    }
  }, [boardShown, commentsFast, holdHeavy, listOpen, searchQuery, searching])

  useEffect(() => {
    if (holdHeavy) return
    if (!filtersOpen) return
    let cancel = false
    setNamesLoading(true)
    cachedJson<typeof EMPTY_NAMES & { error?: string }>("/api/search?part=names")
      .then((data) => {
        if (cancel || !Array.isArray(data.stakes)) return
        setNames({
          jockeys: Array.isArray(data.jockeys) ? data.jockeys : [],
          sires: Array.isArray(data.sires) ? data.sires : [],
          stakes: data.stakes.length > 0 ? data.stakes : EMPTY_NAMES.stakes,
        })
        if (data.error) setSearchError(data.error)
      })
      .catch((error: unknown) => {
        if (!cancel) setSearchError(error instanceof Error ? error.message : "名簿を取得できませんでした。")
      })
      .finally(() => {
        if (!cancel) setNamesLoading(false)
      })
    return () => {
      cancel = true
    }
  }, [boardShown, commentsFast, filtersOpen, holdHeavy])

  useEffect(() => {
    if (view !== "racecard" || holdHeavy) return
    let cancel = false
    cachedJson<{
      entries: RaceEntry[]
      scoreEntries?: RaceEntry[]
      payouts: RacePayout[]
      races: UpcomingRace[]
      source: "database" | "sample"
      error: string | null
    }>("/api/card?part=board")
      .then((data) => {
        if (cancel) return
        setCardBundle(data)
        if (data.error) setSearchError(data.error)
      })
      .catch((error: unknown) => {
        if (!cancel) setSearchError(error instanceof Error ? error.message : "出走表を取得できませんでした。")
      })
    return () => {
      cancel = true
    }
  }, [holdHeavy, view])

  useEffect(() => {
    if (!commentsFast || !cardBundle) return
    const board = document.getElementById("race-board")
    if (!board || board.getBoundingClientRect().top < 120) return
    board.scrollIntoView({ behavior: "auto", block: "start" })
  }, [cardBundle, commentsFast])

  useEffect(() => {
    if (!commentsFast || !boardShown) return
    void cachedJson("/api/search?part=names", "low").catch(() => {})
    void cachedJson<{ entries: RaceEntry[]; races: UpcomingRace[] }>("/api/card?part=spotlight", "low")
      .then((data) => setSpotlight(data))
      .catch(() => {})
  }, [boardShown, commentsFast])

  useEffect(() => {
    if (holdHeavy || !isTop10Open) return
    let cancel = false
    cachedJson<{ entries: RaceEntry[]; races: UpcomingRace[] }>("/api/card?part=spotlight")
      .then((data) => {
        if (!cancel) setSpotlight(data)
      })
      .catch((error: unknown) => {
        if (!cancel) setSearchError(error instanceof Error ? error.message : "注目馬10選を取得できませんでした。")
      })
    return () => {
      cancel = true
    }
  }, [holdHeavy, isTop10Open])

  const distanceChoices = useMemo(() => {
    const set = new Set<number>(DISTANCE_PRESETS)
    for (const distance of filters.distances) set.add(distance)
    for (const distance of filters.exclude.distances) set.add(distance)
    return [...set].sort((a, b) => a - b)
  }, [filters.distances, filters.exclude.distances])

  function patch(partial: Partial<Filters>) {
    if ("venues" in partial || "surfaces" in partial || "distances" in partial || "classes" in partial) {
      stakesToken.current += 1
    }
    setDraft((current) => ({ ...(current ?? filters), ...partial }))
  }

  function pickStakes(name: string) {
    const token = ++stakesToken.current
    let selecting = false
    setDraft((current) => {
      const base = current ?? filters
      selecting = pickMode === "include" && !base.stakesNames.includes(name)
      return toggleChip(base, "stakesNames", name, pickMode)
    })
    if (!selecting) return
    void cachedJson<{ profile: StakesProfile | null }>(`/api/search?part=stakes&name=${encodeURIComponent(name)}`)
      .then((data) => {
        if (stakesToken.current !== token || !data.profile) return
        setDraft((current) => {
          const live = current ?? filters
          if (!live.stakesNames.includes(name)) return live
          return withStakesConditions(live, data.profile as StakesProfile)
        })
      })
      .catch(() => {})
  }

  function pick<K extends keyof ChipFilters>(key: K, value: ChipFilters[K][number]) {
    if (key === "stakesNames" && typeof value === "string") {
      pickStakes(value)
      return
    }
    if (key === "venues" || key === "surfaces" || key === "distances" || key === "classes") {
      stakesToken.current += 1
    }
    setDraft((current) => toggleChip(current ?? filters, key, value, pickMode))
  }

  const boardRaces = useMemo(() => {
    const loaded = cardBundle?.races ?? []
    const preview = commentsFast ? (fastBoard?.race ?? null) : null
    if (!preview) return loaded
    if (loaded.length === 0) return [preview]
    if (loaded.some((item) => item.id === preview.id)) return loaded
    return [preview, ...loaded]
  }, [cardBundle, commentsFast, fastBoard])
  const cardReady = Boolean(cardBundle) || Boolean(fastBoard?.race)
  const cardStatus =
    commentsFast && !fastBoard
      ? "掲示板を読み込んでいます"
      : commentsFast && fastBoard && !fastBoard.race && !cardBundle
        ? "このレースの出走表を取得できませんでした"
        : "出走表を読み込んでいます"

  return (
    <div data-page-root className="flex min-h-full flex-1 flex-col bg-[#07140F] text-[#F7F4EA]">
      <p
        data-board-pending
        className="fixed inset-0 z-[80] hidden items-center justify-center bg-[#07140F] px-6 text-center text-sm text-[#F7F4EA]"
      >
        掲示板を読み込んでいます
      </p>
      <header className="relative overflow-hidden border-b border-[#C4A15A]/30 bg-[#07140F] text-[#F7F4EA]">
        <h1 className="sr-only">翠蹄</h1>
        <img
          src="/header.jpg"
          alt="SUITEI TURF LAB 翠蹄。競馬データで、勝ちを導く。"
          width={1024}
          height={384}
          className="mx-auto block h-auto w-full object-center"
        />
        <div className="relative z-10 mx-auto w-full max-w-7xl px-4 pt-3 pb-3 sm:px-6 sm:pt-4 sm:pb-4 lg:px-8">
          <p className="max-w-3xl text-[13px] leading-5 text-[#E6E2D8] sm:text-sm sm:leading-5">
            15以上の専門指標検索による勝率・回収率の精密分析から、出走表の全頭スコア化・波乱度診断まで備えた本格競馬データラボ。
          </p>
          <SiteMenu current="lab" />
        </div>
      </header>

      <section aria-label="主な導線" className="relative z-20 mx-auto w-full max-w-7xl px-4 pt-4 pb-2 sm:px-6 lg:px-8">
        <div className="relative mt-4 rounded-xl border border-[#C4A15A]/45 bg-[#0E1C16] px-3 pt-4 pb-3 shadow-[0_16px_40px_rgb(0_0_0/0.28)] sm:px-4">
        <h2 className="-mt-7 mb-3 w-fit max-w-full rounded-sm border border-[#F3E2A8]/45 bg-[#07140F] px-2.5 py-1.5 text-[12px] leading-none font-medium tracking-[0.12em] text-[#F3E2A8] sm:-mt-8 sm:mb-3.5 sm:text-sm">
          高期待値・スコア分析
        </h2>
        <div className="grid grid-cols-1 items-start gap-5 min-[720px]:grid-cols-2 min-[720px]:gap-6">
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <p className="text-[11px] leading-none font-medium tracking-[0.12em] text-[#F3E2A8] sm:text-xs">1秒で全頭自動採点・波乱度診断</p>
            <button
              type="button"
              aria-pressed={view === "racecard"}
              onClick={openRaceCard}
              className="pill-shine pill-shine-gold inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-bold whitespace-nowrap active:translate-y-px sm:px-5 sm:text-sm lg:text-base"
            >
              <span className="relative z-10 inline-flex min-h-12 w-full items-center justify-center gap-1 font-bold text-[#1C1408]">
                出走表・全頭一括評価を見る
                <PlateArrow direction="right" />
              </span>
            </button>
            <p className="text-[11px] leading-snug text-muted-foreground sm:text-xs">15以上の専門指標で出走馬全頭を一括ランキング</p>
            <p className="text-left text-xs leading-relaxed text-[#9AA59C]">
              ※AIスコアは出馬表公開時に血統・騎手・枠・脚質・近走指数・斤量・休み明け適性から算出され、レース当日は発走約60分前の速報馬体重・最新の馬場状態・騎手変更などを反映してリアルタイムで自動再計算されます。
            </p>
          </div>
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <p className="text-[11px] leading-none font-medium tracking-[0.12em] text-[#8EE0B4] sm:text-xs">毎週無料・全レースから厳選</p>
            <button
              type="button"
              aria-expanded={isTop10Open}
              aria-controls="expectancy-spotlight"
              onClick={toggleTop10}
              className="pill-shine pill-shine-turf inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-bold whitespace-nowrap active:translate-y-px sm:px-5 sm:text-sm lg:text-base"
            >
              <span className="relative z-10 inline-flex min-h-12 w-full items-center justify-center">
                {isTop10Open ? "本日の高期待値・注目馬10選を閉じる ▲" : "本日の高期待値・注目馬10選 ▼"}
              </span>
            </button>
            <p className="text-[11px] leading-snug text-muted-foreground sm:text-xs">総合スコア上位10頭＆SNS用画像をワンタップ出力</p>
          </div>
        </div>
        {isTop10Open ? (
          <div className="mt-4">
            {spotlight && spotlight.races.length > 0 ? (
              <ExpectancySpotlight entries={spotlight.entries} races={spotlight.races} asOf={asOf} />
            ) : (
              <p className="rounded-2xl bg-card px-4 py-4 text-sm text-muted-foreground ring-1 ring-[#C4A15A]/40">
                {spotlight ? "この開催日の注目馬はまだありません" : "注目馬10選を読み込んでいます"}
              </p>
            )}
          </div>
        ) : null}
        </div>
      </section>

      <main className={cn("mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 lg:px-8", isTop10Open && "hidden", view === "condition" ? "space-y-2 py-2" : "space-y-6 py-6 lg:py-8")}>
        {loadError || searchError ? (
          <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive ring-1 ring-destructive/20">
            {loadError || searchError}
          </p>
        ) : null}
        {view === "racecard" ? (
          <div id="race-card-view" className="scroll-mt-4 space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={openConditionSearch}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#C4A15A]/50 bg-[#0E1C16] px-3.5 text-xs font-medium text-[#F7F4EA] hover:bg-[#163028] sm:text-sm"
              >
                <PlateArrow direction="left" />
                条件検索・データベース分析に戻る
              </button>
            </div>
            {cardReady ? (
              <CardBoard
                entries={cardBundle?.entries ?? []}
                scoreEntries={cardBundle?.scoreEntries}
                payouts={cardBundle?.payouts ?? []}
                races={boardRaces}
                source={cardBundle?.source ?? "database"}
                asOf={asOf}
                boardFocus={boardFocus}
                boardSeed={
                  fastBoard?.race
                    ? { raceId: fastBoard.race.id, comments: fastBoard.comments, error: fastBoard.error }
                    : null
                }
                instantBoard={commentsFast}
              />
            ) : (
              <p className="rounded-2xl bg-card px-4 py-8 text-center text-sm text-muted-foreground">{cardStatus}</p>
            )}
          </div>
        ) : (
        <>
        <FilterContext.Provider value={{ filters, pickMode, pick }}>
        <section id="condition-search" className="relative mt-4 scroll-mt-4 rounded-xl border border-[#C4A15A]/45 bg-[#0E1C16] px-3 py-3 shadow-[0_16px_40px_rgb(0_0_0/0.28)] sm:px-4">
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-3 text-left"
          >
            <span>
              <span className="block font-heading text-base tracking-[0.08em] text-[#F7F4EA]">条件検索</span>
              <span className="mt-0.5 block text-[11px] text-[#E6E2D8]">
                {filtersOpen ? "条件をタップするだけで過去データを即集計" : applied > 0 ? `${applied}件の条件を適用中` : "開くと競馬場・距離・騎手で絞り込めます"}
              </span>
            </span>
            <span className="shrink-0 text-xs font-medium text-[#F3E2A8]">{filtersOpen ? "閉じる" : "開く"}</span>
          </button>
          {filtersOpen ? (
          <div className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              期間
              <select
                aria-label="集計期間"
                value={filters.window}
                onChange={(event) => patch({ window: event.target.value as Filters["window"] })}
                className="h-11 max-w-[12rem] truncate rounded-md border border-border bg-[#10241C] px-2 text-base text-foreground"
              >
                {PERIODS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={actionButtonClass}
                aria-haspopup="dialog"
                aria-expanded={helpOpen}
                onClick={() => setHelpOpen(true)}
              >
                説明
              </Button>
              <Button
                variant="outline"
                size="sm"
                className={actionButtonClass}
                disabled={applied === 0}
                onClick={() => setDraft(EMPTY_FILTERS)}
              >
                クリア{applied > 0 ? ` ${applied}` : ""}
              </Button>
            </div>
          </div>
          {helpOpen ? (
            <SearchHelp onClose={() => setHelpOpen(false)} />
          ) : null}
          <div className="mt-2 flex justify-end">
            <ScrollHint />
          </div>
          <div className="mt-1.5 space-y-1.5">
            <div className="flex items-center gap-2">
              <p className="w-12 shrink-0 text-[11px] font-medium text-muted-foreground">競馬場</p>
              <div className="min-w-0 flex-1">
                <ChoiceRow field="venues" options={VENUES} layout="scroll" />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <p className="w-12 shrink-0 text-[11px] font-medium text-muted-foreground">芝/ダ</p>
              <div className="flex gap-1.5">
                {(["芝", "ダート"] as const).map((surface) => {
                  const selected = filters.surfaces.includes(surface)
                  return (
                    <button
                      key={surface}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => pick("surfaces", surface)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-medium",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-accent"
                      )}
                    >
                      {surface}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <p className="w-12 shrink-0 text-[11px] font-medium text-muted-foreground">距離</p>
              <div className="min-w-0 flex-1">
                <ChoiceRow field="distances" options={distanceChoices} layout="scroll" format={(distance) => `${distance}m`} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <p className="w-12 shrink-0 text-[11px] font-medium text-muted-foreground">性別</p>
              <div className="flex gap-1.5">
                {SEXES.map((sex) => {
                  const selected = filters.sexes.includes(sex)
                  const label = sex === "セン" ? "セン" : `${sex}馬`
                  return (
                    <button
                      key={sex}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => pick("sexes", sex)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-medium",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-accent"
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <p className="w-12 shrink-0 text-[11px] font-medium text-muted-foreground">馬場</p>
              <div className="flex gap-1.5">
                {TRACK_CONDITIONS.map((going) => {
                  const selected = filters.conditions.includes(going)
                  return (
                    <button
                      key={going}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => pick("conditions", going)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-medium",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-accent"
                      )}
                    >
                      {going}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <p className="w-12 shrink-0 text-[11px] font-medium text-muted-foreground">クラス</p>
              <div className="min-w-0 flex-1">
                <ChoiceRow
                  field="classes"
                  options={RACE_CLASSES}
                  layout="scroll"
                  format={(raceClass) => CLASS_LABEL[raceClass]}
                />
              </div>
            </div>
          </div>
            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
              <div className="min-w-0">
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">騎手（任意）</p>
                <NameSuggest
                  field="jockeys"
                  label="騎手"
                  placeholder="名前の一部（ルメ、川田、武豊など）"
                  stats={names.jockeys}
                  loading={namesLoading}
                  include={filters.jockeys}
                  excluded={filters.exclude.jockeys}
                  onPick={(name) => pick("jockeys", name)}
                />
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">種牡馬（任意）</p>
                <NameSuggest
                  field="sires"
                  label="種牡馬"
                  placeholder="名前の一部（キズナ、ロードカナロア、キタサンブラックなど）"
                  stats={names.sires}
                  loading={namesLoading}
                  include={filters.sires}
                  excluded={filters.exclude.sires}
                  onPick={(name) => pick("sires", name)}
                />
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">重賞（任意）</p>
                <NameSuggest
                  field="stakes"
                  label="重賞"
                  placeholder="レース名の一部（有馬、ダービー、記念など）"
                  stats={names.stakes}
                  loading={namesLoading && names.stakes.length === 0}
                  include={filters.stakesNames}
                  excluded={filters.exclude.stakesNames}
                  onPick={(name) => pick("stakesNames", name)}
                />
              </div>
            </div>
          {chips.length > 0 ? (
            <HorizontalChipScroller className="mt-2">
              {chips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => patch(chip.clear)}
                  className={cn(
                    "shrink-0 rounded-full border px-2 py-1 text-[11px] whitespace-nowrap",
                    chip.tone === "exclude"
                      ? "border-destructive/30 bg-destructive/10 text-destructive"
                      : "border-primary/20 bg-accent text-accent-foreground"
                  )}
                >
                  {chip.label}
                  <span className="ml-1 text-muted-foreground">×</span>
                </button>
              ))}
            </HorizontalChipScroller>
          ) : null}
          </div>
          ) : null}
        </section>
        </FilterContext.Provider>

        <section id="analysis-result" className="rounded-2xl bg-card p-3 shadow-sm ring-1 ring-foreground/8">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">検索条件に該当する過去成績</p>
            <div className="flex shrink-0 gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={actionButtonClass}
                disabled={applied === 0}
                onClick={() => {
                  void cachedJson<{ races: RaceEntry[] }>(`/api/search?part=races${searchQuery ? `&${searchQuery}` : ""}`).then((data) => {
                    setRaceRows(data.races)
                    downloadRaceCsv(data.races)
                  })
                }}
              >
                出走CSV
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={actionButtonClass}
                disabled={applied === 0}
                onClick={() => {
                  void cachedJson<{ ranking: BreakdownRow[] }>(
                    `/api/search?part=ranking&rank=${rank}${searchQuery ? `&${searchQuery}` : ""}`
                  ).then((data) => {
                    setRankingRows(data.ranking)
                    downloadRankingCsv(sortBreakdown(data.ranking, sortKey))
                  })
                }}
              >
                順位CSV
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            <div className="rounded-xl bg-muted/70 px-1.5 py-2.5 text-center">
              <p className="text-[11px] text-muted-foreground">勝率</p>
              <p className="mt-1.5 text-lg leading-none font-semibold"><Rate value={summary.winRate} /></p>
            </div>
            <div className="rounded-xl bg-muted/70 px-1.5 py-2.5 text-center">
              <p className="text-[11px] text-muted-foreground">複勝率</p>
              <p className="mt-1.5 text-lg leading-none font-semibold"><Rate value={summary.showRate} /></p>
            </div>
            <div className="rounded-xl bg-muted/70 px-1.5 py-2.5 text-center">
              <p className="text-[11px] text-muted-foreground">単勝回収</p>
              <p className="mt-1.5"><Roi value={summary.winRoi} starts={summary.starts} /></p>
            </div>
            <div className="rounded-xl bg-muted/70 px-1.5 py-2.5 text-center">
              <p className="text-[11px] text-muted-foreground">複勝回収</p>
              <p className="mt-1.5"><Roi value={summary.placeRoi} starts={summary.starts} /></p>
            </div>
          </div>
          <div className="mt-1.5 flex justify-end">
            <ScrollHint />
          </div>
          <p className="mt-1 overflow-x-auto text-[11px] whitespace-nowrap text-muted-foreground">
            {applied === 0 ? (
              "条件を選択してください"
            ) : (
              <>
                該当 {summary.starts}走 · 着度数 {recordLabel(summary)} · 連対率 <Rate value={summary.exactaRate} /> · 平均単勝オッズ {oddsTimes(summary.avgWinPayout, summary.wins > 0)} · 平均複勝 {yen(summary.avgPlacePayout, summary.wins + summary.seconds + summary.thirds > 0)}
                {lowRoiCount > 0 ? <span className="text-rose-300"> · 回収率50%以下 {lowRoiCount}件</span> : null}
              </>
            )}
          </p>
        </section>

        <Card className="overflow-hidden">
          <button
            type="button"
            aria-expanded={rankingOpen}
            onClick={() => setRankingOpen((open) => !open)}
            className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-accent/40 sm:px-5 sm:py-4"
          >
            <div className="min-w-0 flex-1">
              <AccentTitle as="span" title="内訳ランキング" />
              {rankingOpen ? (
                <p className="mt-1 pl-4 text-[11px] leading-4 text-muted-foreground sm:text-xs">
                  選択した条件の勝ちパターンを単勝回収率順に表示
                </p>
              ) : null}
            </div>
            <span className="shrink-0 pt-1 text-xs font-medium text-primary">{rankingOpen ? "閉じる" : "開く"}</span>
          </button>
          {rankingOpen ? (
          <div className="border-t">
            <div role="tablist" aria-label="内訳の切り口" className="grid grid-cols-5 gap-1 px-2 pt-2 pb-2 sm:px-4">
              {RANK_TABS.map((item) => {
                const selected = rank === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setRank(item.id)}
                    className={cn(
                      "flex min-h-11 flex-col items-center justify-center rounded-lg px-0.5 text-center text-[11px] leading-tight font-medium sm:min-h-9 sm:text-xs",
                      selected ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <span className="sm:hidden">
                      {item.lines.map((line) => (
                        <span key={line} className="block">{line}</span>
                      ))}
                    </span>
                    <span className="hidden whitespace-nowrap sm:inline">{item.label}</span>
                  </button>
                )
              })}
            </div>
            {rankingLoading && ranking.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">内訳を集計しています。</p>
            ) : ranking.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                {applied === 0 ? "条件を選択してください。" : "条件に一致するデータがありません。絞り込みを緩めてください。"}
              </p>
            ) : (
              <Table className="table-fixed text-[11px] sm:table-auto sm:text-sm">
                <TableHeader>
                  <TableRow className="bg-muted/60 hover:bg-muted/60">
                    <TableHead className="h-auto w-6 px-1 py-1 text-center align-bottom sm:w-10 sm:px-2">#</TableHead>
                    <TableHead className="h-auto px-1 py-1 align-bottom whitespace-normal sm:px-2">項目</TableHead>
                    {RANK_COLUMNS.map((column) => (
                      <TableHead
                        key={column.key}
                        className={cn(
                          "h-auto px-0.5 py-1 text-right align-bottom whitespace-normal sm:px-2",
                          column.wide && "hidden md:table-cell",
                          column.key === "winRoi" && "w-[3.15rem] sm:w-auto",
                          column.key === "placeRoi" && "w-[3.15rem] sm:w-auto",
                          column.key === "winRate" && "w-[2.7rem] sm:w-auto",
                          column.key === "showRate" && "w-[2.9rem] sm:w-auto",
                          column.key === "starts" && "w-[2.35rem] sm:w-auto"
                        )}
                      >
                        <button
                          type="button"
                          className={cn(
                            "inline-flex w-full flex-col items-end text-[10px] leading-tight font-medium sm:flex-row sm:items-center sm:justify-end sm:gap-0.5 sm:text-xs",
                            sortKey === column.key && "text-primary"
                          )}
                          onClick={() => setSortKey(column.key)}
                        >
                          <span className="sm:hidden">
                            {column.mobile.map((line, lineIndex) => (
                              <span key={line} className="block">
                                {line}
                                {lineIndex === column.mobile.length - 1 && sortKey === column.key ? "↓" : ""}
                              </span>
                            ))}
                          </span>
                          <span className="hidden sm:inline">
                            {column.label}
                            {sortKey === column.key ? "↓" : ""}
                          </span>
                        </button>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ranking.map((row, index) => {
                    const lowItem = isLowRecovery(row.summary)
                    return (
                    <TableRow key={row.key} className="odd:bg-[#163028]">
                      <TableCell className="px-1 py-1.5 text-center text-[10px] text-muted-foreground tabular-nums sm:px-2 sm:text-sm">
                        {index + 1}
                      </TableCell>
                      <TableCell className="px-1 py-1.5 whitespace-normal align-top sm:px-2">
                        <span className="block text-[12px] leading-tight font-medium break-words sm:text-sm">
                          {row.primary}
                          {lowItem ? <span className="ml-1 align-middle"><LowRoiBadge /></span> : null}
                        </span>
                        <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground sm:text-xs">
                          {row.secondary}
                        </span>
                      </TableCell>
                      {RANK_COLUMNS.map((column) => (
                        <TableCell
                          key={column.key}
                          className={cn(
                            "px-0.5 py-1.5 text-right align-middle sm:px-2",
                            column.wide && "hidden md:table-cell",
                            column.key === "starts" && "pr-1 sm:pr-4"
                          )}
                        >
                          <RankValue column={column.key} summary={row.summary} />
                        </TableCell>
                      ))}
                    </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </div>
          ) : null}
        </Card>

        <RaceList rows={raceRows} total={searching ? summary.starts : 0} idle={applied === 0} loading={listLoading} open={listOpen} page={listPage} onOpen={setListOpen} onPage={setListPage} />
        <RoiChart entries={[]} />
        </>
        )}
      </main>
      <SiteFooter />
      <button
        type="button"
        aria-label="上へ戻る"
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        className="fixed right-3 bottom-3 z-40 flex size-9 items-center justify-center rounded-full bg-[oklch(0.32_0.055_163/0.72)] text-sm text-white shadow-md ring-1 ring-white/35 backdrop-blur-sm hover:bg-[oklch(0.32_0.055_163/0.9)]"
      >
        ↑
      </button>
    </div>
  )
}

const RACE_PAGE_SIZE = 20

function SearchHelp({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose()
    }
    document.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener("keydown", onKey)
    }
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
      <button type="button" aria-label="閉じる" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="機能の説明"
        className="relative w-full max-w-lg rounded-t-2xl bg-card px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-2xl sm:m-4 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold">条件検索の説明</p>
          <button type="button" onClick={onClose} className="rounded-full px-3 py-1.5 text-sm font-medium text-primary">
            閉じる
          </button>
        </div>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
          <li>
            通常レースは過去5年分、重賞は過去10年分を集計します（クラスの「重賞」または重賞名簿からレースを選んだ場合のみ10年集計となり、期間の違うデータは混ざりません）。
          </li>
          <li>
            競馬場、芝/ダ、距離、騎手、種牡馬などの条件を1つ以上選ぶと、該当する過去成績と回収率をその場で集計します。何も選んでいないあいだは勝率・複勝率・回収率・該当走数は 0 です。
          </li>
        </ul>
      </div>
    </div>,
    document.body
  )
}

function RaceList({
  rows,
  total,
  idle,
  loading,
  open,
  page,
  onOpen,
  onPage,
}: {
  rows: RaceEntry[]
  total: number
  idle: boolean
  loading: boolean
  open: boolean
  page: number
  onOpen: (open: boolean) => void
  onPage: (page: number) => void
}) {
  const pageCount = Math.max(1, Math.ceil(rows.length / RACE_PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const start = safePage * RACE_PAGE_SIZE
  const shown = rows.slice(start, start + RACE_PAGE_SIZE)
  return (
    <Card id="race-list" className="overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
        className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left hover:bg-accent/40 sm:px-5"
      >
        <AccentTitle
          as="span"
          title="該当レース一覧"
          description={
            open
              ? "条件に一致した出走の最新50件です。PCIは各馬、PCI3は1〜3着平均、RPCIはレース全体のペースです。20件ずつ表示します。"
              : idle
                ? "条件を選択してください"
                : `該当する過去レースは ${total} 走です`
          }
        />
        <span className="shrink-0 text-xs font-medium text-primary">{open ? "閉じる" : "開く"}</span>
      </button>
      {open ? (
        <CardContent className="border-t px-0">
          {loading && rows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">該当レースを読み込んでいます。</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              {idle ? "条件を選択してください。" : "条件に一致するデータがありません。"}
            </p>
          ) : (
            <>
              <div className="flex justify-end px-4 pt-3 sm:px-5">
                <ScrollHint />
              </div>
              <Table className="min-w-[1280px]">
                <TableHeader>
                  <TableRow className="bg-muted/60 hover:bg-muted/60">
                    <TableHead className="pl-4">日付</TableHead>
                    <TableHead>レース</TableHead>
                    <TableHead>馬名</TableHead>
                    <TableHead className="text-right">着順</TableHead>
                    <TableHead className="text-right">上がり3F</TableHead>
                    <TableHead className="text-right">PCI</TableHead>
                    <TableHead className="text-right">PCI3</TableHead>
                    <TableHead className="text-right">RPCI</TableHead>
                    <TableHead className="text-right">指数</TableHead>
                    <TableHead>継続</TableHead>
                    <TableHead className="pr-4">間隔</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((entry) => (
                    <TableRow key={entry.id} className="odd:bg-[#163028]">
                      <TableCell className="pl-4 whitespace-nowrap tabular-nums">{entry.date}</TableCell>
                      <TableCell className="whitespace-nowrap">{entry.raceName}</TableCell>
                      <TableCell className="whitespace-nowrap font-medium">{entry.horse}</TableCell>
                      <TableCell className="text-right tabular-nums">{entry.finish}</TableCell>
                      <TableCell className="text-right tabular-nums">{entry.last3f.toFixed(1)}</TableCell>
                      <TableCell className="text-right tabular-nums">{entry.pci === null ? "—" : entry.pci.toFixed(1)}</TableCell>
                      <TableCell className="text-right tabular-nums">{entry.pci3 === null ? "—" : entry.pci3.toFixed(1)}</TableCell>
                      <TableCell className="text-right tabular-nums">{entry.rpci === null ? "—" : entry.rpci.toFixed(1)}</TableCell>
                      <TableCell className="text-right tabular-nums">{entry.speedIndex ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{entry.rideStreak}</TableCell>
                      <TableCell className="pr-4 whitespace-nowrap">{entry.interval}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <p className="text-xs text-muted-foreground tabular-nums">
                  {start + 1}–{start + shown.length} / 最新{rows.length}件（全{total}走）
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={actionButtonClass}
                    disabled={safePage === 0}
                    onClick={() => onPage(safePage - 1)}
                  >
                    前の20件
                  </Button>
                  <span className="min-w-16 text-center text-xs tabular-nums text-muted-foreground">
                    {safePage + 1} / {pageCount}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={actionButtonClass}
                    disabled={safePage >= pageCount - 1}
                    onClick={() => onPage(safePage + 1)}
                  >
                    次の20件
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      ) : null}
    </Card>
  )
}
