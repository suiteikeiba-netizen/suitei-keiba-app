"use client"

import { Children, createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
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
import { downloadRaceCsv, downloadRankingCsv } from "@/lib/csv"
import { rankNames, uniqueHorseNames, type NameCount } from "@/lib/name-rank"
import { CardBoard } from "@/components/card-board"
import { ExpectancySpotlight } from "@/components/expectancy-ten"
import { actionButtonClass, segmentButtonClass, segmentOffClass, segmentOnClass, segmentTrayClass } from "@/components/chrome"
import { AccentTitle, ScrollHint } from "@/components/section-mark"
import { SiteFooter } from "@/components/site-guide"
import { RoiChart } from "@/components/roi-chart"
import { hasLiveRaceData } from "@/lib/expectancy-roi"
import {
  breakdown,
  directionLabel,
  filterRaces,
  isLowRecovery,
  loopLabel,
  recordLabel,
  sortBreakdown,
  summarize,
  type BreakdownKind,
  type SortKey,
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
import type { UpcomingRace } from "@/lib/upcoming"
import { isGradedRace } from "@/lib/stakes"
import { inDataWindow, windowCaption } from "@/lib/window"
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

function raceClassFromName(raceName: string): RaceClass | null {
  const name = raceName.normalize("NFKC")
  if (name.includes("新馬")) return "新馬"
  if (name.includes("未勝利")) return "未勝利"
  if (name.includes("3勝")) return "3勝"
  if (name.includes("2勝")) return "2勝"
  if (name.includes("1勝")) return "1勝"
  if (/オープン|OP|リステッド/.test(name)) return "OP"
  if (isGradedRace(name)) return "重賞"
  return null
}

const PERIODS: { id: DataWindow; label: string }[] = [
  { id: "standard", label: "標準 平場5年（重賞10年）" },
  { id: "3", label: "直近3年" },
  { id: "1", label: "直近1年" },
  { id: "all", label: "全期間" },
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

function readHistoryPop() {
  return historyPop
}

const RANK_TABS: { id: BreakdownKind; label: string; detail: string }[] = [
  {
    id: "course",
    label: "コース・距離別",
    detail: "競馬場、種別、距離、回り、内外、開催コース",
  },
  {
    id: "pedigree",
    label: "種牡馬・系統別",
    detail: "父と父系統",
  },
  {
    id: "connections",
    label: "騎手・厩舎別",
    detail: "騎手と調教師、所属",
  },
  {
    id: "style",
    label: "枠番・脚質別",
    detail: "枠番と4角の脚質",
  },
  {
    id: "popularity",
    label: "人気別",
    detail: "単勝人気",
  },
]

const SORTS: { key: SortKey; label: string }[] = [
  { key: "starts", label: "レース数" },
  { key: "winRate", label: "勝率" },
  { key: "exactaRate", label: "連対率" },
  { key: "showRate", label: "複勝率" },
  { key: "winRoi", label: "単勝回収" },
  { key: "placeRoi", label: "複勝回収" },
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
              ? "border-border bg-white text-foreground hover:border-destructive/45 hover:bg-destructive/10"
              : "border-border bg-white text-foreground hover:border-primary/35 hover:bg-accent",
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

function LinkedNameRow({
  title,
  names,
  selected,
  onPick,
}: {
  title: string
  names: readonly string[]
  selected: readonly string[]
  onPick: (name: string) => void
}) {
  if (names.length === 0) return null
  return (
    <div className="mt-3">
      <p className="text-[11px] font-semibold tracking-[0.14em] text-primary uppercase">{title}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {names.map((name) => {
          const on = selected.includes(name)
          return (
            <button
              key={name}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(name)}
              className={cn(
                "min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium",
                on
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-white text-foreground hover:border-primary/35 hover:bg-accent"
              )}
            >
              {name}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function NameSuggest({
  field,
  label,
  stats,
  compact = false,
}: {
  field: "sires" | "jockeys"
  label: string
  stats: readonly NameCount[]
  compact?: boolean
}) {
  const context = useContext(FilterContext)
  const listId = useId()
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  if (!context) return null
  const include = context.filters[field]
  const excluded = context.filters.exclude[field]
  const needle = query.trim().toLowerCase()
  const matches = (needle ? stats.filter((item) => item.name.toLowerCase().includes(needle)) : stats).slice(0, 40)

  function choose(name: string) {
    context?.pick(field, name)
    setQuery("")
    setOpen(false)
  }

  return (
    <div className={compact ? "space-y-1" : "space-y-2"}>
      {include.length > 0 || excluded.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {include.map((name) => (
            <Chip key={`in-${name}`} tone="include" pickMode={context.pickMode} onClick={() => context.pick(field, name)}>
              {name}
            </Chip>
          ))}
          {excluded.map((name) => (
            <Chip key={`out-${name}`} tone="exclude" pickMode={context.pickMode} onClick={() => context.pick(field, name)}>
              {name}
            </Chip>
          ))}
        </div>
      ) : null}
      <div className="relative">
        <Input
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={label}
          value={query}
          placeholder={compact ? "候補をタップ" : "タップして候補を選ぶ"}
          className={compact ? "h-8 px-2 text-xs" : "h-11"}
          onClick={() => setOpen(true)}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            setOpen(true)
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false)
            if (event.key !== "Enter") return
            event.preventDefault()
            const exact = stats.find((item) => item.name.toLowerCase() === needle)
            if (exact) choose(exact.name)
          }}
        />
        {open ? (
          <ul
            id={listId}
            role="listbox"
            aria-label={label}
            className={cn(
              "absolute z-30 mt-1 w-full overflow-auto rounded-xl bg-card py-1 shadow-lg ring-1 ring-foreground/10",
              compact ? "max-h-48" : "max-h-64"
            )}
          >
            {matches.length === 0 ? (
              <li className="px-3 py-2 text-xs text-muted-foreground">該当する候補がありません</li>
            ) : (
              matches.map((item) => {
                const selected = include.includes(item.name)
                return (
                  <li key={item.name} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => choose(item.name)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 px-3 text-left hover:bg-accent",
                        compact ? "min-h-9 text-xs" : "min-h-11 text-sm"
                      )}
                    >
                      <span className={cn("font-medium", selected && "text-primary")}>{item.name}</span>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                        {item.wins}勝 {item.starts}走
                      </span>
                    </button>
                  </li>
                )
              })
            )}
          </ul>
        ) : null}
      </div>
    </div>
  )
}

function Rate({ value }: { value: number }) {
  return <span className="tabular-nums">{value.toFixed(1)}%</span>
}

function LowRoiBadge() {
  return (
    <span className="inline-flex rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] leading-none font-bold text-rose-700 ring-1 ring-rose-200">
      50%以下
    </span>
  )
}

function Roi({ value, large = false, starts = 1 }: { value: number; large?: boolean; starts?: number }) {
  const low = starts >= 1 && value <= 50
  const hot = value > 100
  return (
    <span
      className={cn(
        "inline-flex items-baseline rounded-md tabular-nums",
        large ? "px-1.5 py-0.5 text-3xl tracking-tight" : "px-1.5 py-0.5 text-sm",
        low
          ? "bg-rose-50 font-bold text-rose-700"
          : hot
            ? "bg-profit font-semibold text-profit-foreground ring-1 ring-[#d4b15a]"
            : "font-semibold text-foreground"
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

export function RaceExplorer({
  entries,
  loadError,
  upcoming,
  upcomingSource,
  asOf,
}: {
  entries: RaceEntry[]
  loadError: string | null
  upcoming: UpcomingRace[]
  upcomingSource: "database" | "sample"
  asOf: string
}) {
  const urlSearch = useSyncExternalStore(subscribeUrl, readUrlSearch, () => null)
  const historyMark = useSyncExternalStore(subscribeUrl, readHistoryPop, () => 0)
  const [draft, setDraft] = useState<Filters | null>(null)
  const [seenHistory, setSeenHistory] = useState(0)
  const [rank, setRank] = useState<BreakdownKind>("course")
  const [pickMode, setPickMode] = useState<PickMode>("include")
  const [sortKey, setSortKey] = useState<SortKey>("winRoi")
  const [rankingOpen, setRankingOpen] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [listPage, setListPage] = useState(0)
  const [mode, setMode] = useState<"analysis" | "card">("analysis")
  const [spotlightOpen, setSpotlightOpen] = useState(false)
  const [linkedRace, setLinkedRace] = useState<{ id: string; label: string; jockeys: string[]; sires: string[] } | null>(null)
  if (historyMark !== seenHistory) {
    setSeenHistory(historyMark)
    if (historyMark !== 0) setDraft(null)
  }
  const filters = draft ?? (urlSearch === null ? null : filtersFromSearch(urlSearch)) ?? EMPTY_FILTERS

  useEffect(() => {
    if (mode !== "analysis" || !linkedRace) return
    document.getElementById("race-link-picks")?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [linkedRace, mode])

  useEffect(() => {
    if (urlSearch === null || draft === null) return
    const query = filtersToQuery(draft)
    const next = query ? `${window.location.pathname}?${query}` : window.location.pathname
    const current = `${window.location.pathname}${window.location.search}`
    if (current !== next) window.history.replaceState(null, "", next)
  }, [draft, urlSearch])

  const matched = useMemo(() => filterRaces(entries, filters, asOf), [asOf, entries, filters])
  const listKey = `${matched.length}:${matched[0]?.id ?? ""}:${matched.at(-1)?.id ?? ""}`
  const [seenListKey, setSeenListKey] = useState(listKey)
  if (seenListKey !== listKey) {
    setSeenListKey(listKey)
    setListPage(0)
  }
  const periodCount = useMemo(
    () => entries.filter((entry) => inDataWindow(entry, filters.window, asOf)).length,
    [asOf, entries, filters.window]
  )
  const summary = useMemo(() => summarize(matched), [matched])
  const ranking = useMemo(
    () => sortBreakdown(breakdown(matched, rank), sortKey),
    [matched, rank, sortKey]
  )
  const lowRoiCount = useMemo(() => ranking.filter((row) => isLowRecovery(row.summary)).length, [ranking])
  const applied = totalFilterCount(filters)
  const chips = useMemo(() => activeChips(filters), [filters])
  const currentRank = RANK_TABS.find((item) => item.id === rank) ?? RANK_TABS[0]

  const namePool = useMemo(() => {
    const base = {
      ...filters,
      jockeys: [],
      sires: [],
      exclude: { ...filters.exclude, jockeys: [], sires: [] },
    }
    return filterRaces(entries, base, asOf)
  }, [asOf, entries, filters])
  const nameStats = useMemo(
    () => ({ jockeys: rankNames(namePool, "jockey"), sires: rankNames(namePool, "sire") }),
    [namePool]
  )

  const distanceChoices = useMemo(() => {
    const set = new Set<number>(DISTANCE_PRESETS)
    for (const distance of filters.distances) set.add(distance)
    for (const distance of filters.exclude.distances) set.add(distance)
    return [...set].sort((a, b) => a - b)
  }, [filters.distances, filters.exclude.distances])

  function openLinkedSearch(race: UpcomingRace) {
    const raceClass = raceClassFromName(race.raceName)
    setLinkedRace({
      id: race.id,
      label: `${race.raceNo}R ${race.raceName}`,
      jockeys: uniqueHorseNames(race.horses, "jockey"),
      sires: uniqueHorseNames(race.horses, "sire"),
    })
    if (raceClass) {
      setPickMode("include")
      setDraft((current) => {
        const base = current ?? filters
        return {
          ...base,
          classes: [raceClass],
          exclude: {
            ...base.exclude,
            classes: base.exclude.classes.filter((item) => item !== raceClass),
          },
        }
      })
    }
    setMode("analysis")
  }

  function setLinkedName(field: "jockeys" | "sires", name: string) {
    setDraft((current) => {
      const base = current ?? filters
      const included = base[field].includes(name)
      return {
        ...base,
        [field]: included ? base[field].filter((item) => item !== name) : [...base[field], name],
        exclude: {
          ...base.exclude,
          [field]: base.exclude[field].filter((item) => item !== name),
        },
      }
    })
  }

  function patch(partial: Partial<Filters>) {
    setDraft((current) => ({ ...(current ?? filters), ...partial }))
  }

  function pick<K extends keyof ChipFilters>(key: K, value: ChipFilters[K][number]) {
    setDraft((current) => toggleChip(current ?? filters, key, value, pickMode))
  }

  return (
    <div className="flex min-h-full flex-1 flex-col bg-[radial-gradient(circle_at_top_left,oklch(0.94_0.03_158),transparent_32%),linear-gradient(180deg,oklch(0.975_0.012_155),oklch(0.99_0.004_140))]">
      <header className="relative overflow-hidden border-b border-white/10 bg-[oklch(0.22_0.04_160)] text-white">
        <h1 className="sr-only">翠蹄</h1>
        <img
          src="/header.jpg"
          alt="SUITEI TURF LAB 翠蹄。競馬データで、勝ちを導く。"
          width={1024}
          height={384}
          className="mx-auto block h-auto w-full object-center"
        />
        {mode === "card" ? (
          <p className="relative z-10 mx-auto w-full max-w-7xl px-4 pt-1.5 text-[11px] leading-4 text-white/70 sm:px-6 lg:px-8">
            <span className="block">登録 {entries.length} 走</span>
            <span className="block">
              {hasLiveRaceData(entries) ? "JRA-VAN実データ稼働中" : "デモデータ表示中（JRA-VAN連携待機）"}
            </span>
            <span className="block">回収率 100%超を強調</span>
          </p>
        ) : null}
        <p className="relative z-10 mx-auto w-full max-w-7xl px-4 pt-1.5 pb-3 text-[13px] leading-5 text-[oklch(0.94_0.03_155)] sm:px-6 sm:pt-2 sm:pb-4 sm:text-sm sm:leading-5 lg:px-8">
          <span className="block max-w-3xl">
            15以上の専門指標検索による勝率・回収率の精密分析から、出走表の全頭スコア化・波乱度診断まで備えた本格競馬データラボ。
          </span>
        </p>
      </header>

      <section aria-label="主な導線" className="relative z-20 mx-auto w-full max-w-7xl px-4 pt-4 pb-2 sm:px-6 lg:px-8">
        <div className="relative mt-4 rounded-xl border-2 border-[#0e6b45] bg-[#f4faf6] px-3 pt-4 pb-3 shadow-sm sm:px-4">
        <div className="mb-3 flex flex-col gap-1.5 sm:mb-2 sm:flex-row sm:items-center sm:gap-2">
          <h2 className="-mt-7 w-fit max-w-full rounded-md bg-[#0c5c3c] px-2.5 py-1.5 text-[12px] leading-none font-bold text-white sm:-mt-8 sm:text-sm">
            ⚡ ワンタップAI予想・注目馬
          </h2>
          <p className="text-[11px] leading-snug font-medium text-[#3d6b56] sm:text-xs">ボタンひとつで本日の注目馬や全頭スコアを即表示</p>
        </div>
        <div className="grid grid-cols-1 items-start gap-5 min-[720px]:grid-cols-2 min-[720px]:gap-6">
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <p className="text-[11px] leading-none font-bold tracking-wide text-[#0B2E1E] sm:text-xs">＼ 1秒で全頭自動採点・波乱度診断 ／</p>
            <button
              type="button"
              aria-pressed={mode === "card"}
              onClick={() => setMode((current) => (current === "card" ? "analysis" : "card"))}
              className="pill-shine pill-shine-gold inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-bold whitespace-nowrap active:translate-y-px sm:px-5 sm:text-sm lg:text-base"
            >
              <span className="relative z-10 inline-flex items-center gap-1 font-bold text-[#0B2E1E]">
                {mode === "card" ? <PlateArrow direction="left" /> : null}
                {mode === "card" ? "条件検索・DB分析に戻る" : "出走表・全頭一括評価を見る"}
                {mode === "card" ? null : <PlateArrow direction="right" />}
              </span>
            </button>
            <p className="text-[11px] leading-snug text-muted-foreground sm:text-xs">15以上の専門指標で出走馬全頭を一括ランキング</p>
          </div>
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <p className="text-[11px] leading-none font-bold tracking-wide text-[#047857] sm:text-xs">＼ 毎日無料！全レースから厳選 ／</p>
            <button
              type="button"
              aria-expanded={spotlightOpen}
              aria-controls="expectancy-spotlight"
              onClick={() => setSpotlightOpen((current) => !current)}
              className="pill-shine pill-shine-turf inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-bold whitespace-nowrap active:translate-y-px sm:px-5 sm:text-sm lg:text-base"
            >
              <span className="relative z-10">
                {spotlightOpen ? "本日の高期待値・注目馬10選を閉じる ▲" : "本日の高期待値・注目馬10選 ▼"}
              </span>
            </button>
            <p className="text-[11px] leading-snug text-muted-foreground sm:text-xs">総合スコア上位10頭＆SNS用画像をワンタップ出力</p>
          </div>
        </div>
        {spotlightOpen ? (
          <div className="mt-4">
            <ExpectancySpotlight entries={entries} races={upcoming} asOf={asOf} />
          </div>
        ) : null}
        </div>
      </section>

      <main className={cn("mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 lg:px-8", mode === "analysis" ? "space-y-2 py-2" : "space-y-6 py-6 lg:py-8")}>
        {loadError ? (
          <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive ring-1 ring-destructive/20">
            {loadError}
          </p>
        ) : null}
        {mode === "card" ? (
          <CardBoard
            entries={entries}
            races={upcoming}
            source={upcomingSource}
            asOf={asOf}
            onSearchRace={openLinkedSearch}
          />
        ) : (
        <>
        {linkedRace ? (
          <section id="race-link-picks" className="scroll-mt-4 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/8 sm:p-5">
            <p className="font-heading text-lg">{linkedRace.label}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              このレースの出走騎手・出走種牡馬です。タップすると検索条件に入り、成績が絞り込まれます。
            </p>
            <LinkedNameRow
              title="出走騎手"
              names={linkedRace.jockeys}
              selected={filters.jockeys}
              onPick={(name) => setLinkedName("jockeys", name)}
            />
            <LinkedNameRow
              title="出走種牡馬"
              names={linkedRace.sires}
              selected={filters.sires}
              onPick={(name) => setLinkedName("sires", name)}
            />
          </section>
        ) : null}
        <FilterContext.Provider value={{ filters, pickMode, pick }}>
        <section className="relative mt-4 rounded-xl border-2 border-[#0e6b45] bg-[#f4faf6] px-3 pt-4 pb-3 shadow-sm sm:px-4">
          <div className="mb-2 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
            <h2 className="-mt-7 w-fit max-w-full rounded-md bg-[#0c5c3c] px-2.5 py-1.5 text-[12px] leading-none font-bold text-white sm:-mt-8 sm:text-sm">
              🔍 条件検索・データベース分析
            </h2>
            <p className="text-[11px] leading-snug font-medium text-[#3d6b56] sm:text-xs">条件をタップするだけで過去データを即集計</p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              期間
              <select
                aria-label="集計期間"
                value={filters.window}
                onChange={(event) => patch({ window: event.target.value as Filters["window"] })}
                className="h-7 max-w-[12rem] truncate rounded-md border border-border bg-white px-1.5 text-[11px] text-foreground"
              >
                {PERIODS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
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
                          : "border-border bg-white text-foreground hover:bg-accent"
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
                          : "border-border bg-white text-foreground hover:bg-accent"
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
                          : "border-border bg-white text-foreground hover:bg-accent"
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
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="min-w-0">
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">騎手（任意）</p>
                <NameSuggest field="jockeys" label="騎手" stats={nameStats.jockeys} compact />
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">種牡馬（任意）</p>
                <NameSuggest field="sires" label="種牡馬" stats={nameStats.sires} compact />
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
        </section>
        </FilterContext.Provider>

        <section id="analysis-result" className="rounded-2xl bg-card p-3 shadow-sm ring-1 ring-foreground/8">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">検索条件に該当する過去成績</p>
            <div className="flex shrink-0 gap-1.5">
              <Button type="button" variant="outline" size="sm" className={actionButtonClass} disabled={matched.length === 0} onClick={() => downloadRaceCsv(matched)}>
                出走CSV
              </Button>
              <Button type="button" variant="outline" size="sm" className={actionButtonClass} disabled={ranking.length === 0} onClick={() => downloadRankingCsv(ranking)}>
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
            該当 {summary.starts}走 · 着度数 {recordLabel(summary)} · 連対率 <Rate value={summary.exactaRate} /> · 平均単勝オッズ {oddsTimes(summary.avgWinPayout, summary.wins > 0)} · 平均複勝 {yen(summary.avgPlacePayout, summary.wins + summary.seconds + summary.thirds > 0)}
            {lowRoiCount > 0 ? <span className="text-rose-700"> · 回収率50%以下 {lowRoiCount}件</span> : null}
          </p>
        </section>

        <Card className="overflow-hidden">
          <button
            type="button"
            aria-expanded={rankingOpen}
            onClick={() => setRankingOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left hover:bg-accent/40 sm:px-5"
          >
            <AccentTitle as="span" title="内訳ランキング" />
            <span className="shrink-0 text-xs font-medium text-primary">{rankingOpen ? "閉じる" : "開く"}</span>
          </button>
          {rankingOpen ? (
          <>
          <CardHeader className="gap-4 border-t border-b">
            <AccentTitle
              as="span"
              title="出走条件別ランキング"
              description={`${currentRank.detail}で分割し、${SORTS.find((item) => item.key === sortKey)?.label}の高い順です。`}
            />
            <div role="tablist" aria-label="内訳の切り口" className={segmentTrayClass}>
              {RANK_TABS.map((item) => {
                const selected = rank === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setRank(item.id)}
                    className={cn(segmentButtonClass, selected ? segmentOnClass : segmentOffClass)}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </CardHeader>
          <div className="flex justify-end px-4 pt-3 sm:px-5">
            <ScrollHint />
          </div>
          <CardContent className="px-0">
            {ranking.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                条件に一致するデータがありません。絞り込みを緩めてください。
              </p>
            ) : (
              <Table className="min-w-[880px]">
                <TableHeader>
                  <TableRow className="bg-muted/60 hover:bg-muted/60">
                    <TableHead className="pl-4">#</TableHead>
                    <TableHead>項目</TableHead>
                    <TableHead>内訳</TableHead>
                    {SORTS.map((sort) => (
                      <TableHead key={sort.key} className="text-right">
                        <button
                          type="button"
                          className={cn(
                            "inline-flex items-center justify-end gap-1",
                            sortKey === sort.key && "text-primary"
                          )}
                          onClick={() => setSortKey(sort.key)}
                        >
                          {sort.label}
                          {sortKey === sort.key ? "↓" : ""}
                        </button>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ranking.map((row, index) => {
                    const lowItem = isLowRecovery(row.summary)
                    return (
                    <TableRow key={row.key}>
                      <TableCell className="pl-4 text-muted-foreground tabular-nums">
                        {index + 1}
                      </TableCell>
                      <TableCell className="font-medium whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          {row.primary}
                          {lowItem ? <LowRoiBadge /> : null}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                        {row.secondary}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.summary.starts}
                        <span className="ml-1 text-[11px] text-muted-foreground">
                          {recordLabel(row.summary)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Rate value={row.summary.winRate} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Rate value={row.summary.exactaRate} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Rate value={row.summary.showRate} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Roi value={row.summary.winRoi} starts={row.summary.starts} />
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Roi value={row.summary.placeRoi} starts={row.summary.starts} />
                      </TableCell>
                    </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
          </>
          ) : null}
        </Card>

        <RaceList matched={matched} open={listOpen} page={listPage} onOpen={setListOpen} onPage={setListPage} />
        <RoiChart entries={entries} />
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

function RaceList({
  matched,
  open,
  page,
  onOpen,
  onPage,
}: {
  matched: RaceEntry[]
  open: boolean
  page: number
  onOpen: (open: boolean) => void
  onPage: (page: number) => void
}) {
  const pageCount = Math.max(1, Math.ceil(matched.length / RACE_PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const start = safePage * RACE_PAGE_SIZE
  const shown = matched.slice(start, start + RACE_PAGE_SIZE)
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
              ? "条件に一致した出走です。PCIは各馬、PCI3は1〜3着平均、RPCIはレース全体のペースです。20件ずつ表示します。"
              : `該当する過去レースを ${matched.length} 走表示できます`
          }
        />
        <span className="shrink-0 text-xs font-medium text-primary">{open ? "閉じる" : "開く"}</span>
      </button>
      {open ? (
        <CardContent className="border-t px-0">
          {matched.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              条件に一致するデータがありません。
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
                    <TableRow key={entry.id}>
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
                  {start + 1}–{start + shown.length} / {matched.length}走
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
