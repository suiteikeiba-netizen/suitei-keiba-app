"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import { AdminWeekdayXPost } from "@/components/admin-weekday-x-post"
import type { RaceComment } from "@/components/race-board"
import { SiteFooter } from "@/components/site-guide"
import { SiteMenu } from "@/components/site-menu"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { SubpageNavBar } from "@/components/subpage-nav-bar"
import { JockeyLab, LabSwitch, courseLabQuery, jockeyLabQuery, labQueryFrom, pedigreeLabQuery, stakesLabQuery, type CourseTarget } from "@/components/lab-profiles"
import type { PedigreeKind } from "@/lib/pedigree-catalog"
import { findStakesById } from "@/lib/stakes-catalog"
import { boardTargetFromLocation } from "@/lib/share"
import { cachedJson, peekCachedJson } from "@/lib/client-cache"
import type { RaceEntry } from "@/lib/types"
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import type { AiTicketRace, RacePayout, Top10RoiRecord } from "@/lib/expectancy-roi"
import type { PlanRoiRace } from "@/lib/stat-plan"
import type { SpotlightDayResult } from "@/lib/meeting-data"
import type { ComputedRaceAnalysis } from "@/lib/race-analysis"
import type { UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"
import { cn } from "@/lib/utils"

type LabSearchModal =
  | { lab: "jockey"; name: string; course: string }
  | { lab: "course"; target: CourseTarget }
  | { lab: "stakes"; id: string; jockey: string }
  | { lab: "pedigree"; kind: PedigreeKind; name: string; course: string }

function labSearchModalTitle(modal: LabSearchModal) {
  if (modal.lab === "jockey") return modal.name
  if (modal.lab === "course") return `${modal.target.venue} ${modal.target.surface}${modal.target.distance}m`
  if (modal.lab === "pedigree") return modal.name
  return findStakesById(modal.id)?.name ?? "重賞データ"
}

function labSearchModalLabel(modal: LabSearchModal) {
  if (modal.lab === "jockey") return "騎手別データ"
  if (modal.lab === "course") return "コース別データ"
  if (modal.lab === "pedigree") return modal.kind === "sire" ? "種牡馬データ" : "母父データ"
  return "重賞データ"
}

function scrollSearchToTop() {
  const node = document.getElementById("data-search")
  if (!node) return
  const nav = document.querySelector("[data-subpage-nav]")
  const offset = nav instanceof HTMLElement ? nav.getBoundingClientRect().height : 0
  const top = node.getBoundingClientRect().top + window.scrollY - offset
  window.scrollTo({ top: Math.max(0, top), behavior: "auto" })
}

function entryOpensDataSearch(entry: string) {
  const url = new URL(entry, "https://suitei.local")
  if (url.hash === "#data-search") return true
  const lab = url.searchParams.get("lab")
  if (lab !== "jockey" && lab !== "course" && lab !== "stakes" && lab !== "pedigree") return false
  return !url.searchParams.get("jockey") && !url.searchParams.get("venue") && !url.searchParams.get("stakes") && !url.searchParams.get("pedigree")
}

function LoadingPanel({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-8 text-center text-sm text-[#4A5568] shadow-[0_2px_12px_rgba(27,67,50,0.06)]"
    >
      <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
      <span>{label}</span>
    </div>
  )
}

const CardBoard = dynamic(() => import("@/components/card-board").then((m) => m.CardBoard), {
  loading: () => <LoadingPanel label="出走表を読み込み中…" />,
})

const ExpectancySpotlight = dynamic(() => import("@/components/expectancy-ten").then((m) => m.ExpectancySpotlight), {
  loading: () => <LoadingPanel label="注目馬10選を読み込み中…" />,
})

const CourseLab = dynamic(() => import("@/components/lab-profiles").then((m) => m.CourseLab), {
  loading: () => <LoadingPanel label="コース別データを読み込み中…" />,
})

const StakesLab = dynamic(() => import("@/components/lab-profiles").then((m) => m.StakesLab), {
  loading: () => <LoadingPanel label="重賞データを読み込み中…" />,
})

const PedigreeLab = dynamic(() => import("@/components/lab-profiles").then((m) => m.PedigreeLab), {
  loading: () => <LoadingPanel label="血統データを読み込み中…" />,
})

const RoiChart = dynamic(() => import("@/components/roi-chart").then((m) => m.RoiChart), {
  loading: () => <LoadingPanel label="回収率実績を読み込み中…" />,
})

const TicketRoiChart = dynamic(() => import("@/components/ticket-roi-chart").then((m) => m.TicketRoiChart), {
  loading: () => <LoadingPanel label="買い目回収率を読み込み中…" />,
})

function PlateArrow({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 10 12" aria-hidden className="inline-block h-[0.85em] w-[0.7em] fill-current">
      <path d={direction === "right" ? "M1.2 0.6 L8.8 6 L1.2 11.4 Z" : "M8.8 0.6 L1.2 6 L8.8 11.4 Z"} />
    </svg>
  )
}

function subscribeUrl(onChange: () => void) {
  window.addEventListener("popstate", onChange)
  return () => window.removeEventListener("popstate", onChange)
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

type LabView = "jockey" | "course" | "stakes" | "pedigree"

function readLabSearch(search: string): {
  key: string
  lab: LabView
  jockey: string
  jcourse: string
  venue: string
  surface: string
  distance: number
  stakes: string
  sjockey: string
  pkind: PedigreeKind
  pedigree: string
  pcourse: string
} | null {
  const params = new URLSearchParams(search)
  if (params.get("tab") === "comments" || params.get("view") === "card") return null
  const lab = params.get("lab")
  if (lab !== "jockey" && lab !== "course" && lab !== "stakes" && lab !== "pedigree") return null
  const distance = Number(params.get("distance"))
  const pkindRaw = params.get("pkind")
  const pkind: PedigreeKind = pkindRaw === "broodmareSire" ? "broodmareSire" : "sire"
  return {
    key: labQueryFrom(params),
    lab,
    jockey: params.get("jockey") ?? "",
    jcourse: params.get("jcourse") ?? "",
    venue: params.get("venue") ?? "",
    surface: params.get("surface") ?? "",
    distance,
    stakes: params.get("stakes") ?? "",
    sjockey: params.get("sjockey") ?? "",
    pkind,
    pedigree: params.get("pedigree") ?? "",
    pcourse: params.get("pcourse") ?? "",
  }
}

export function RaceExplorer({ loadError }: { loadError: string | null }) {
  const [asOf, setAsOf] = useState("")
  useEffect(() => {
    setAsOf(todayInTokyo())
  }, [])
  const urlSearch = useSyncExternalStore(subscribeUrl, readUrlSearch, () => null)
  const commentsRaceId = useSyncExternalStore(subscribeUrl, readCommentsRaceId, () => null)
  const [view, setView] = useState<"racecard" | LabView>("jockey")
  const [lab, setLab] = useState<LabView>("jockey")
  const [jockeyName, setJockeyName] = useState("")
  const [jockeyCourse, setJockeyCourse] = useState("")
  const [courseTarget, setCourseTarget] = useState<CourseTarget | null>(null)
  const [stakesId, setStakesId] = useState("")
  const [stakesJockey, setStakesJockey] = useState("")
  const [pedigreeKind, setPedigreeKind] = useState<PedigreeKind>("sire")
  const [pedigreeName, setPedigreeName] = useState("")
  const [pedigreeCourse, setPedigreeCourse] = useState("")
  const [fromCard, setFromCard] = useState(false)
  const [inLabSubpage, setInLabSubpage] = useState(false)
  const [labSearchModal, setLabSearchModal] = useState<LabSearchModal | null>(null)
  const alignSearchOnOpen = useRef<string | null>(null)
  const [appliedLab, setAppliedLab] = useState<string | null>(null)
  const labBoot = urlSearch ? readLabSearch(urlSearch) : null
  if (labBoot && labBoot.key !== appliedLab) {
    setAppliedLab(labBoot.key)
    setInLabSubpage(true)
    setLab(labBoot.lab)
    if (labBoot.lab === "jockey") {
      setJockeyName(labBoot.jockey)
      setJockeyCourse(labBoot.jcourse)
      setView("jockey")
    } else if (labBoot.lab === "course") {
      setView("course")
      if (labBoot.venue && labBoot.surface && Number.isInteger(labBoot.distance)) {
        setCourseTarget({ venue: labBoot.venue, surface: labBoot.surface, distance: labBoot.distance })
      }
    } else if (labBoot.lab === "pedigree") {
      setView("pedigree")
      setPedigreeKind(labBoot.pkind)
      setPedigreeName(labBoot.pedigree)
      setPedigreeCourse(labBoot.pcourse)
    } else {
      setView("stakes")
      setStakesId(labBoot.stakes)
      setStakesJockey(labBoot.sjockey)
    }
  }
  const [boardFocus, setBoardFocus] = useState<string | null>(null)
  const [commentsFast, setCommentsFast] = useState(false)
  const [boardShown, setBoardShown] = useState(false)
  const [fastBoard, setFastBoard] = useState<{
    race: UpcomingRace | null
    analysis?: ComputedRaceAnalysis | null
    aiPrediction?: RaceAiPredictionBundle | null
    comments: RaceComment[]
    error: string
  } | null>(null)
  const [isTop10Open, setIsTop10Open] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [cardBundle, setCardBundle] = useState<{
    entries: RaceEntry[]
    scoreEntries?: RaceEntry[]
    payouts: RacePayout[]
    races: UpcomingRace[]
    initialRace?: UpcomingRace | null
    initialAnalysis?: ComputedRaceAnalysis | null
    initialAiPrediction?: RaceAiPredictionBundle | null
    source: "database" | "sample"
  } | null>(null)
  const [spotlight, setSpotlight] = useState<{
    days?: SpotlightDayResult[]
    entries?: RaceEntry[]
    races?: UpcomingRace[]
  } | null>(null)
  const [roiRecords, setRoiRecords] = useState<{
    top10Records: Top10RoiRecord[]
    ticketRaces: AiTicketRace[]
    planRaces: PlanRoiRace[]
  } | null>(null)
  const prefetchedCardRef = useRef(false)

  function prefetchCardBoard() {
    if (prefetchedCardRef.current) return
    prefetchedCardRef.current = true
    void import("@/components/card-board").catch(() => {})
    void cachedJson("/api/card?part=board", "auto").catch(() => {
      prefetchedCardRef.current = false
    })
  }
  const scrollIntent = useRef<"racecard" | "restoreCard" | "top10" | "board" | "lab" | null>(null)
  const savedCardScrollY = useRef<number | null>(null)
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
      cachedJson<{
        race: UpcomingRace | null
        analysis?: ComputedRaceAnalysis | null
        aiPrediction?: RaceAiPredictionBundle | null
      }>(raceUrl, "high").catch(() => ({
        race: null,
        analysis: null,
        aiPrediction: null,
      })),
      import("@/components/race-board").then((m) => m.fetchRaceComments(commentsRaceId)),
    ]).then(([raceBody, commentBody]) => {
      if (cancel) return
      setFastBoard({
        race: raceBody.race,
        analysis: raceBody.analysis ?? null,
        aiPrediction: raceBody.aiPrediction ?? null,
        comments: commentBody.comments,
        error: commentBody.error,
      })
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
    if (intent === "restoreCard" && view === "racecard") {
      scrollIntent.current = null
      const restoreY = savedCardScrollY.current
      savedCardScrollY.current = null
      if (restoreY !== null && typeof window !== "undefined") {
        window.scrollTo({ top: restoreY, behavior: "auto" })
        return
      }
      document.getElementById("race-card-view")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
    if (intent === "racecard" && view === "racecard") {
      scrollIntent.current = null
      document.getElementById("race-card-view")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
    if (intent === "top10" && isTop10Open) {
      scrollIntent.current = null
      document.getElementById("expectancy-spotlight")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
    if (intent === "lab" && view !== "racecard") {
      scrollIntent.current = null
      scrollSearchToTop()
    }
  }, [view, isTop10Open])

  useLayoutEffect(() => {
    if (alignSearchOnOpen.current?.startsWith("done:")) return
    if (alignSearchOnOpen.current === null) {
      alignSearchOnOpen.current = `${window.location.pathname}${window.location.search}${window.location.hash}`
    }
    if (view === "racecard" || !document.getElementById("data-search")) return
    const opened = alignSearchOnOpen.current
    if (entryOpensDataSearch(opened)) scrollSearchToTop()
    alignSearchOnOpen.current = `done:${opened}`
  }, [view])

  function pushUrlState(next: string, mode: "push" | "replace" = "push") {
    if (typeof window === "undefined") return
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (current === next) return
    try {
      if (mode === "replace") {
        window.history.replaceState(null, "", next)
      } else {
        window.history.pushState(null, "", next)
      }
    } catch {
      // 履歴操作が制限される環境では無視
    }
  }

  function writeLab(query: string, mode: "push" | "replace" = "push") {
    const params = new URLSearchParams(window.location.search)
    for (const key of ["view", "race", "lab", "jockey", "jcourse", "venue", "surface", "distance", "stakes", "sjockey", "pkind", "pedigree", "pcourse"]) params.delete(key)
    new URLSearchParams(query).forEach((value, key) => {
      if (value) params.set(key, value)
    })
    const qs = params.toString()
    const next = `${window.location.pathname}${qs ? `?${qs}` : ""}`
    pushUrlState(next, mode)
  }

  function writeCardUrl(mode: "push" | "replace" = "push") {
    if (typeof window === "undefined") return
    const params = new URLSearchParams()
    params.set("view", "card")
    try {
      const savedId = window.sessionStorage.getItem("suitei:lastRaceId")
      if (savedId && savedId.trim()) params.set("race", savedId.trim())
    } catch {
      // ignore
    }
    pushUrlState(`${window.location.pathname}?${params.toString()}`, mode)
  }

  function returnToCardPreservingScroll() {
    scrollIntent.current = savedCardScrollY.current !== null ? "restoreCard" : "racecard"
    setIsTop10Open(false)
    setFromCard(false)
    setInLabSubpage(false)
    setView("racecard")
    writeCardUrl("push")
  }

  function openRaceCard() {
    scrollIntent.current = "racecard"
    setAsOf((current) => current || todayInTokyo())
    setIsTop10Open(false)
    setFromCard(false)
    setInLabSubpage(false)
    setView("racecard")
    writeCardUrl("push")
  }

  function goTop() {
    setIsTop10Open(false)
    setFromCard(false)
    setInLabSubpage(false)
    setJockeyName("")
    setJockeyCourse("")
    setCourseTarget(null)
    setStakesId("")
    setStakesJockey("")
    setPedigreeName("")
    setPedigreeCourse("")
    setLab("jockey")
    setView("jockey")
    writeLab("", "push")
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
  }

  function handleSubpageBack() {
    if (isTop10Open) {
      setIsTop10Open(false)
      if (view === "racecard") {
        scrollIntent.current = savedCardScrollY.current !== null ? "restoreCard" : "racecard"
        writeCardUrl("push")
      } else {
        writeLab("", "push")
        if (typeof window !== "undefined") {
          window.scrollTo({ top: 0, behavior: "smooth" })
        }
      }
      return
    }
    if (fromCard && view !== "racecard") {
      returnToCardPreservingScroll()
      return
    }
    if (view === "racecard") {
      goTop()
      return
    }
    if (view === "stakes" && stakesId) {
      setStakesId("")
      setStakesJockey("")
      writeLab(stakesLabQuery("", ""), "push")
      return
    }
    if (view === "pedigree" && pedigreeName) {
      setPedigreeName("")
      setPedigreeCourse("")
      writeLab(pedigreeLabQuery(pedigreeKind, "", ""), "push")
      return
    }
    goTop()
  }

  function returnToLab() {
    if (typeof window !== "undefined" && view === "racecard") {
      savedCardScrollY.current = window.scrollY
    }
    scrollIntent.current = "lab"
    setFromCard(true)
    setInLabSubpage(true)
    setView(lab)
    writeLab(
      lab === "jockey"
        ? jockeyLabQuery(jockeyName, jockeyCourse)
        : lab === "course"
          ? courseLabQuery(courseTarget)
          : lab === "pedigree"
            ? pedigreeLabQuery(pedigreeKind, pedigreeName, pedigreeCourse)
            : stakesLabQuery(stakesId, stakesJockey),
      "push"
    )
  }

  function openJockeyLab(name: string, fromRaceCard: boolean) {
    const trimmed = name.trim()
    if (!trimmed) return
    if (fromRaceCard) {
      if (typeof window !== "undefined") savedCardScrollY.current = window.scrollY
      setFromCard(true)
    }
    setInLabSubpage(true)
    setIsTop10Open(false)
    setCourseTarget(null)
    setStakesId("")
    setStakesJockey("")
    setPedigreeName("")
    setPedigreeCourse("")
    setJockeyName(trimmed)
    setJockeyCourse("")
    setLab("jockey")
    setView("jockey")
    writeLab(jockeyLabQuery(trimmed, ""), "push")
    scrollIntent.current = "lab"
  }

  function openCourseLab(course: CourseTarget, fromRaceCard: boolean) {
    if (fromRaceCard) {
      if (typeof window !== "undefined") savedCardScrollY.current = window.scrollY
      setFromCard(true)
    }
    setInLabSubpage(true)
    setIsTop10Open(false)
    setJockeyName("")
    setJockeyCourse("")
    setStakesId("")
    setStakesJockey("")
    setPedigreeName("")
    setPedigreeCourse("")
    setCourseTarget(course)
    setLab("course")
    setView("course")
    writeLab(courseLabQuery(course), "push")
    scrollIntent.current = "lab"
  }

  function showLab(next: LabView) {
    setIsTop10Open(false)
    const switching = next !== lab
    const leavingResult =
      switching && (Boolean(jockeyName) || Boolean(courseTarget) || Boolean(stakesId) || Boolean(pedigreeName))
    if (switching) {
      setLabSearchModal(null)
      setJockeyName("")
      setJockeyCourse("")
      setCourseTarget(null)
      setStakesId("")
      setStakesJockey("")
      setPedigreeName("")
      setPedigreeCourse("")
      if (next === "pedigree") setPedigreeKind("sire")
    }
    setInLabSubpage(fromCard)
    setLab(next)
    setView(next)
    const query = switching
      ? next === "jockey"
        ? ""
        : next === "course"
          ? courseLabQuery(null)
          : next === "pedigree"
            ? pedigreeLabQuery("sire", "", "")
            : stakesLabQuery("")
      : next === "jockey"
        ? jockeyLabQuery(jockeyName, jockeyCourse)
        : next === "course"
          ? courseLabQuery(courseTarget)
          : next === "pedigree"
            ? pedigreeLabQuery(pedigreeKind, pedigreeName, pedigreeCourse)
            : stakesLabQuery(stakesId, stakesJockey)
    writeLab(query)
    scrollIntent.current = leavingResult ? "lab" : null
  }

  function toggleTop10() {
    setAsOf((current) => current || todayInTokyo())
    if (!isTop10Open) {
      if (typeof window !== "undefined" && view === "racecard") {
        savedCardScrollY.current = window.scrollY
      }
      scrollIntent.current = "top10"
      setIsTop10Open(true)
      pushUrlState(`${window.location.pathname}?view=top10`, "push")
    } else {
      setIsTop10Open(false)
      if (view === "racecard") {
        scrollIntent.current = savedCardScrollY.current !== null ? "restoreCard" : "racecard"
        writeCardUrl("push")
      } else {
        writeLab("", "push")
      }
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get("view") === "top10") {
      setAsOf((current) => current || todayInTokyo())
      setIsTop10Open(true)
      return
    }
    const target = boardTargetFromLocation(window.location.search, window.location.hash)
    if (target === null) return
    const wantsComments = params.get("tab") === "comments" || window.location.hash === "#race-board" || window.location.hash === "#comments"
    let resolvedTarget = target
    if (!resolvedTarget) {
      try {
        const savedId = window.sessionStorage.getItem("suitei:lastRaceId")
        if (savedId && savedId.trim()) resolvedTarget = savedId.trim()
      } catch {
        // ignore
      }
    }
    setBoardFocus(resolvedTarget)
    scrollIntent.current = wantsComments ? "board" : "racecard"
    setAsOf((current) => current || todayInTokyo())
    setIsTop10Open(false)
    setInLabSubpage(false)
    setView("racecard")
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search)
      const viewParam = params.get("view")
      if (viewParam === "top10") {
        setAsOf((current) => current || todayInTokyo())
        setIsTop10Open(true)
        return
      }
      if (viewParam === "card" || params.get("tab") === "comments") {
        setIsTop10Open(false)
        setFromCard(false)
        setInLabSubpage(false)
        setView("racecard")
        if (savedCardScrollY.current !== null) {
          scrollIntent.current = "restoreCard"
        }
        return
      }
      const nextLab = readLabSearch(window.location.search)
      if (nextLab) {
        setIsTop10Open(false)
        setInLabSubpage(true)
        setLab(nextLab.lab)
        setView(nextLab.lab)
        setJockeyName(nextLab.lab === "jockey" ? nextLab.jockey : "")
        setJockeyCourse(nextLab.lab === "jockey" ? nextLab.jcourse : "")
        setCourseTarget(
          nextLab.lab === "course" && nextLab.venue && nextLab.surface && Number.isInteger(nextLab.distance)
            ? { venue: nextLab.venue, surface: nextLab.surface, distance: nextLab.distance }
            : null
        )
        setPedigreeKind(nextLab.lab === "pedigree" ? nextLab.pkind : "sire")
        setPedigreeName(nextLab.lab === "pedigree" ? nextLab.pedigree : "")
        setPedigreeCourse(nextLab.lab === "pedigree" ? nextLab.pcourse : "")
        setStakesId(nextLab.lab === "stakes" ? nextLab.stakes : "")
        setStakesJockey(nextLab.lab === "stakes" ? nextLab.sjockey : "")
        return
      }
      // トップへ戻す
      setIsTop10Open(false)
      setFromCard(false)
      setInLabSubpage(false)
      setJockeyName("")
      setJockeyCourse("")
      setCourseTarget(null)
      setStakesId("")
      setStakesJockey("")
      setPedigreeName("")
      setPedigreeCourse("")
      setLab("jockey")
      setView("jockey")
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  useEffect(() => {
    if (view === "racecard" || commentsFast) return
    prefetchCardBoard()
  }, [commentsFast, view])

  useEffect(() => {
    if (view !== "racecard" || holdHeavy) return
    let cancel = false
    const targetQuery = boardFocus ? `&target=${encodeURIComponent(boardFocus)}` : ""
    const boardUrl = `/api/card?part=board${targetQuery}`
    type BoardPayload = {
      entries: RaceEntry[]
      scoreEntries?: RaceEntry[]
      payouts: RacePayout[]
      races: UpcomingRace[]
      initialRace?: UpcomingRace | null
      initialAnalysis?: ComputedRaceAnalysis | null
      initialAiPrediction?: RaceAiPredictionBundle | null
      source: "database" | "sample"
      error: string | null
    }
    const peekedBoard = peekCachedJson<BoardPayload>(boardUrl)
    if (peekedBoard) setCardBundle(peekedBoard)
    cachedJson<BoardPayload>(boardUrl)
      .then((data) => {
        if (cancel) return
        setCardBundle(data)
        if (data.error) setPageError(data.error)
      })
      .catch((error: unknown) => {
        if (!cancel) setPageError(error instanceof Error ? error.message : "出走表を取得できませんでした。")
      })
    return () => {
      cancel = true
    }
  }, [boardFocus, holdHeavy, view])

  useEffect(() => {
    if (!commentsFast || !cardBundle) return
    const board = document.getElementById("race-board")
    if (!board || board.getBoundingClientRect().top < 120) return
    board.scrollIntoView({ behavior: "auto", block: "start" })
  }, [cardBundle, commentsFast])

  useEffect(() => {
    if (holdHeavy) return
    let cancel = false
    cachedJson<{ top10Records?: Top10RoiRecord[]; ticketRaces?: AiTicketRace[]; planRaces?: PlanRoiRace[] }>("/api/card?part=roi", "low")
      .then((data) => {
        if (cancel) return
        setRoiRecords({
          top10Records: Array.isArray(data.top10Records) ? data.top10Records : [],
          ticketRaces: Array.isArray(data.ticketRaces) ? data.ticketRaces : [],
          planRaces: Array.isArray(data.planRaces) ? data.planRaces : [],
        })
      })
      .catch(() => {})
    return () => {
      cancel = true
    }
  }, [holdHeavy])

  useEffect(() => {
    void import("@/components/expectancy-ten")
    void import("@/components/card-board")
  }, [])

  useEffect(() => {
    if (holdHeavy) return
    let cancel = false
    const spotlightUrl = "/api/card?part=spotlight"
    const peekedSpotlight = peekCachedJson<{ days?: SpotlightDayResult[]; entries?: RaceEntry[]; races?: UpcomingRace[] }>(
      spotlightUrl
    )
    if (peekedSpotlight) setSpotlight(peekedSpotlight)
    cachedJson<{ days?: SpotlightDayResult[]; entries?: RaceEntry[]; races?: UpcomingRace[] }>(spotlightUrl)
      .then((data) => {
        if (!cancel) setSpotlight(data)
      })
      .catch((error: unknown) => {
        if (!cancel && isTop10Open) {
          setPageError(error instanceof Error ? error.message : "注目馬10選を取得できませんでした。")
        }
      })
    return () => {
      cancel = true
    }
  }, [holdHeavy, isTop10Open])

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
      ? "掲示板を読み込み中…"
      : commentsFast && fastBoard && !fastBoard.race && !cardBundle
        ? "このレースの出走表を取得できませんでした"
        : "出走表を読み込み中…"

  const hasLabResult =
    (view === "jockey" && Boolean(jockeyName)) ||
    (view === "course" && Boolean(courseTarget)) ||
    (view === "stakes" && Boolean(stakesId)) ||
    (view === "pedigree" && Boolean(pedigreeName))

  const isLabFocusMode = view !== "racecard" && !isTop10Open && hasLabResult

  const showSubpageNav = view === "racecard" || isTop10Open || hasLabResult || (fromCard && inLabSubpage)

  const isHomeView = view !== "racecard" && !showSubpageNav && !isLabFocusMode

  const selectedStakesItem = stakesId ? findStakesById(stakesId) : null
  const subpageTitle = isTop10Open
    ? "注目馬10選"
    : view === "racecard"
      ? "出走表・AI評価"
      : view === "jockey"
        ? jockeyName
          ? `${jockeyName}（騎手データ）`
          : "データ検索"
        : view === "course"
          ? courseTarget
            ? `${courseTarget.venue}${courseTarget.surface}${courseTarget.distance}m`
            : "データ検索"
          : view === "pedigree"
            ? pedigreeName
              ? `${pedigreeName}（${pedigreeKind === "sire" ? "種牡馬" : "母父"}）`
              : "データ検索"
            : view === "stakes"
              ? selectedStakesItem
                ? stakesJockey
                  ? `${selectedStakesItem.name}・${stakesJockey}`
                  : `${selectedStakesItem.name}（${selectedStakesItem.grade}）`
                : "データ検索"
              : ""

  return (
    <div data-page-root className="flex min-h-full flex-1 flex-col bg-[#FAF9F5] text-[#1A202C]">
      {showSubpageNav ? (
        <SubpageNavBar
          title={subpageTitle}
          onBack={handleSubpageBack}
          onOpenCard={openRaceCard}
          onOpenTop10={toggleTop10}
          onOpenTop={goTop}
          cardActive={view === "racecard" && !isTop10Open}
          top10Active={isTop10Open}
        />
      ) : null}
      <p
        data-board-pending
        className="fixed inset-0 z-[80] hidden items-center justify-center bg-[#FAF9F5] px-6 text-center text-sm text-[#1A202C]"
      >
        掲示板を読み込み中…
      </p>
      {!isLabFocusMode ? (
        <>
          <header className="relative overflow-hidden border-b border-[#E5E3DB] bg-gradient-to-b from-[#FFFFFF] to-[#FAF9F5] text-[#1A202C]">
            <h1 className="sr-only">翠蹄</h1>
            <img
              src="/header.webp?v=20261207"
              alt="SUITEI TURF LAB 翠蹄。競馬データで、勝ちを導く。"
              width={1400}
              height={788}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="mx-auto block h-auto w-full sm:max-h-[420px] sm:object-cover sm:object-center"
            />
            <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-col items-center gap-2.5 px-3.5 py-3 sm:px-6 sm:py-3.5 lg:px-8">
              <p className="intro-copy text-center text-sm leading-relaxed font-medium text-[#2A302B]">
                <span className="whitespace-nowrap">独自AIの勝率×期待値診断とデータ検索。</span>
                <br />
                <span className="whitespace-nowrap">感覚を排除し、データで勝ちを導く競馬ラボ。</span>
              </p>
              <SiteMenu current="lab" />
            </div>
          </header>
          <AdminWeekdayXPost />

          <section aria-label="主な導線" className="relative z-20 mx-auto w-full max-w-7xl px-3.5 pt-4 pb-1.5 sm:px-6 sm:pt-5 sm:pb-2 lg:px-8">
            <div className="relative mt-2.5 rounded-2xl border border-[#B7791F]/30 bg-white px-3.5 pt-4 pb-3.5 shadow-[0_4px_20px_rgba(27,67,50,0.06)] sm:mt-3.5 sm:px-5 sm:pb-4">
              <h2 className="-mt-7 mb-2.5 w-fit max-w-full rounded-md border border-[#B7791F]/35 bg-[#FDF6E7] px-3 py-1 text-xs leading-none font-bold tracking-[0.12em] text-[#975A16] shadow-xs sm:-mt-8 sm:mb-3 sm:py-1.5 sm:text-sm">
                高期待値・スコア分析
              </h2>
              <div className="grid grid-cols-1 items-start gap-3 min-[720px]:grid-cols-2 min-[720px]:gap-5">
                <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
                  <p className="text-xs leading-none font-bold tracking-[0.08em] text-[#975A16]">AI全頭自動採点・波乱度診断</p>
                  <button
                    type="button"
                    aria-pressed={view === "racecard"}
                    onClick={openRaceCard}
                    onPointerEnter={prefetchCardBoard}
                    onTouchStart={prefetchCardBoard}
                    className="pill-shine pill-shine-gold inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-bold whitespace-nowrap active:translate-y-px sm:min-h-[52px] sm:px-5 sm:text-sm lg:text-base"
                  >
                    <span aria-hidden="true" className="pill-gloss" />
                    <span className="relative z-10 inline-flex min-h-12 w-full items-center justify-center gap-1.5 font-bold text-[#1C1408]">
                      今日の出走表・AI全頭評価を見る
                      <PlateArrow direction="right" />
                    </span>
                  </button>
                  <p className="text-xs leading-relaxed text-[#4A5568] sm:text-sm">出走馬全頭を一括スコア化・最新オッズ反映</p>
                </div>
                <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
                  <p className="text-xs leading-none font-bold tracking-[0.08em] text-[#1B4332]">毎週無料・全レースから厳選</p>
                  <button
                    type="button"
                    aria-expanded={isTop10Open}
                    aria-controls="expectancy-spotlight"
                    onClick={toggleTop10}
                    className="pill-shine pill-shine-turf inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-bold whitespace-nowrap active:translate-y-px sm:min-h-[52px] sm:px-5 sm:text-sm lg:text-base"
                  >
                    <span aria-hidden="true" className="pill-gloss" />
                    <span className="relative z-10 inline-flex min-h-12 w-full items-center justify-center">
                      {isTop10Open ? "本日の高期待値・注目馬10選を閉じる ▲" : "本日の高期待値・注目馬10選"}
                    </span>
                  </button>
                  <p className="text-xs leading-relaxed text-[#4A5568] sm:text-sm">総合スコア上位10頭＆SNS用画像をワンタップ出力</p>
                </div>
              </div>
              <details className="mt-3 border-t border-[#E2E8E4] pt-2.5 text-left">
                <summary className="cursor-pointer list-none text-sm font-semibold text-[#1B4332] hover:text-[#143527]">
                  ※ AIスコアの算出・当日自動更新について
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-[#4A5568]">
                  新AIスコアは「学習済みAIの勝率（7割）＋コース適性や買い条件の加点（3割）」を主軸に算出し、レース当日は発走約60分前の速報馬体重・最新の馬場状態・オッズ・騎手変更などを反映して発走10分前まで自動更新され、発走10分前で推奨印・出馬表（印・勝率・期待値・オッズ）・買い目プランを完全確定ロックします。
                </p>
              </details>
              {isTop10Open ? (
                <div className="mt-3">
                  {spotlight && ((spotlight.days && spotlight.days.length > 0) || (spotlight.races && spotlight.races.length > 0)) ? (
                    <ExpectancySpotlight
                      days={spotlight.days}
                      entries={spotlight.entries}
                      races={spotlight.races}
                      asOf={asOf}
                    />
                  ) : spotlight ? (
                    <p className="rounded-2xl bg-card px-4 py-4 text-sm text-muted-foreground ring-1 ring-[#C4A15A]/40">
                      この開催日の注目馬はまだありません
                    </p>
                  ) : (
                    <LoadingPanel label="注目馬10選を読み込み中…" />
                  )}
                </div>
              ) : null}
            </div>
          </section>
        </>
      ) : null}

      <main className={cn("mx-auto w-full max-w-7xl flex-1 space-y-5 px-3.5 py-4 sm:space-y-6 sm:px-6 sm:py-6 lg:px-8 lg:py-8", isTop10Open && "hidden")}>
        {loadError || pageError ? (
          <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive ring-1 ring-destructive/20">
            {loadError || pageError}
          </p>
        ) : null}
        <div className={cn("scroll-mt-14 space-y-3", view !== "racecard" && "hidden")} id={view === "racecard" ? "race-card-view" : undefined}>
          {view === "racecard" ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={returnToLab}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] shadow-xs hover:bg-[#E8F1EC] sm:text-sm"
              >
                <PlateArrow direction="left" />
                データラボに戻る
              </button>
            </div>
          ) : null}
          {cardReady ? (
            <CardBoard
              entries={cardBundle?.entries ?? []}
              scoreEntries={cardBundle?.scoreEntries}
              payouts={cardBundle?.payouts ?? []}
              ticketRoiRaces={roiRecords?.ticketRaces}
              planRoiRaces={roiRecords?.planRaces}
              races={boardRaces}
              initialRace={cardBundle?.initialRace ?? fastBoard?.race ?? null}
              initialAnalysis={cardBundle?.initialAnalysis ?? fastBoard?.analysis ?? null}
              initialAiPrediction={cardBundle?.initialAiPrediction ?? fastBoard?.aiPrediction ?? null}
              source={cardBundle?.source ?? "database"}
              asOf={asOf}
              boardFocus={boardFocus}
              boardSeed={
                fastBoard?.race
                  ? { raceId: fastBoard.race.id, comments: fastBoard.comments, error: fastBoard.error }
                  : null
              }
              instantBoard={commentsFast}
              onOpenJockey={(name) => openJockeyLab(name, true)}
              onOpenCourse={(course) => openCourseLab(course, true)}
            />
          ) : view === "racecard" ? (
            cardStatus.endsWith("…") ? (
              <LoadingPanel label={cardStatus} />
            ) : (
              <p className="rounded-2xl bg-card px-4 py-8 text-center text-sm text-muted-foreground">{cardStatus}</p>
            )
          ) : null}
        </div>
        {view !== "racecard" ? (
          <div id="data-search">
            <LabSwitch value={lab} onChange={showLab} />
            {view === "jockey" ? (
              <JockeyLab
                name={jockeyName}
                courseKey={jockeyCourse}
                onName={(next) => {
                  if (next && !jockeyName && !fromCard) {
                    setLabSearchModal({ lab: "jockey", name: next, course: "" })
                    return
                  }
                  setInLabSubpage(Boolean(next))
                  setJockeyName(next)
                  setJockeyCourse("")
                  writeLab(jockeyLabQuery(next, ""))
                }}
                onCourse={(key) => {
                  setJockeyCourse(key)
                  writeLab(jockeyLabQuery(jockeyName, key))
                }}
                onBackToCard={fromCard ? returnToCardPreservingScroll : undefined}
              />
            ) : null}
            {view === "course" ? (
              <CourseLab
                course={courseTarget}
                onCourse={(next) => {
                  if (next && !courseTarget && !fromCard) {
                    setLabSearchModal({ lab: "course", target: next })
                    return
                  }
                  setCourseTarget(next)
                  writeLab(courseLabQuery(next))
                }}
                onBackToCard={fromCard ? returnToCardPreservingScroll : undefined}
              />
            ) : null}
            {view === "stakes" ? (
              <StakesLab
                stakesId={stakesId}
                jockeyName={stakesJockey}
                onStakes={(next) => {
                  if (next && !stakesId && !fromCard) {
                    setLabSearchModal({ lab: "stakes", id: next, jockey: "" })
                    return
                  }
                  setStakesId(next)
                  setStakesJockey("")
                  writeLab(stakesLabQuery(next, ""))
                }}
                onJockey={(next) => {
                  setStakesJockey(next)
                  writeLab(stakesLabQuery(stakesId, next))
                }}
                onBackToCard={fromCard ? returnToCardPreservingScroll : undefined}
              />
            ) : null}
            {view === "pedigree" ? (
              <PedigreeLab
                kind={pedigreeKind}
                name={pedigreeName}
                courseKey={pedigreeCourse}
                onKind={(next) => {
                  setPedigreeKind(next)
                  setPedigreeName("")
                  setPedigreeCourse("")
                  writeLab(pedigreeLabQuery(next, "", ""))
                }}
                onName={(next) => {
                  if (next && !pedigreeName && !fromCard) {
                    setLabSearchModal({ lab: "pedigree", kind: pedigreeKind, name: next, course: "" })
                    return
                  }
                  setInLabSubpage(Boolean(next))
                  setPedigreeName(next)
                  setPedigreeCourse("")
                  writeLab(pedigreeLabQuery(pedigreeKind, next, ""))
                }}
                onCourse={(key) => {
                  setPedigreeCourse(key)
                  writeLab(pedigreeLabQuery(pedigreeKind, pedigreeName, key))
                }}
                onBackToCard={fromCard ? returnToCardPreservingScroll : undefined}
              />
            ) : null}
          </div>
        ) : null}
        {isHomeView ? (
          <>
            <RoiChart entries={[]} records={roiRecords?.top10Records} />
            <TicketRoiChart entries={[]} payouts={[]} precomputedRaces={roiRecords?.ticketRaces ?? []} planRaces={roiRecords?.planRaces ?? []} />
          </>
        ) : null}
      </main>
      {labSearchModal ? (
        <ModalFrame
          labelledBy="lab-search-modal-title"
          onClose={() => setLabSearchModal(null)}
          zClassName="z-[60]"
          panelClassName="md:w-[95vw] md:max-w-6xl border border-[#E2E8E4] bg-[#F8F9F6] text-[#1A202C] shadow-2xl"
        >
          <div className={cn(modalHeaderClass, "flex items-start justify-between gap-3 border-b border-[#E2E8E4] bg-white px-4 py-3 sm:px-5")}>
            <div className="min-w-0">
              <p className="text-[11px] font-bold tracking-wide text-[#B7791F]">{labSearchModalLabel(labSearchModal)}</p>
              <h3 id="lab-search-modal-title" className="truncate font-heading text-lg font-bold text-[#1B4332]">
                {labSearchModalTitle(labSearchModal)}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setLabSearchModal(null)}
              aria-label="データを閉じる"
              className="shrink-0 cursor-pointer rounded-lg border border-[#DCE4DE] bg-[#F4F6F3] px-3 py-1.5 text-xs font-bold text-[#1B4332] hover:bg-[#E7EFEA]"
            >
              × 閉じる
            </button>
          </div>
          <div className={cn(modalBodyClass, "p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5 [&_.top-11]:static")}>
            {labSearchModal.lab === "jockey" ? (
              <JockeyLab
                name={labSearchModal.name}
                courseKey={labSearchModal.course}
                onName={(next) => {
                  if (!next) {
                    setLabSearchModal(null)
                    return
                  }
                  setLabSearchModal({ lab: "jockey", name: next, course: "" })
                }}
                onCourse={(key) => {
                  setLabSearchModal((current) => (current?.lab === "jockey" ? { ...current, course: key } : current))
                }}
              />
            ) : null}
            {labSearchModal.lab === "course" ? (
              <CourseLab
                course={labSearchModal.target}
                onCourse={(next) => {
                  if (!next) {
                    setLabSearchModal(null)
                    return
                  }
                  setLabSearchModal({ lab: "course", target: next })
                }}
              />
            ) : null}
            {labSearchModal.lab === "stakes" ? (
              <StakesLab
                stakesId={labSearchModal.id}
                jockeyName={labSearchModal.jockey}
                onStakes={(next) => {
                  if (!next) {
                    setLabSearchModal(null)
                    return
                  }
                  setLabSearchModal({ lab: "stakes", id: next, jockey: "" })
                }}
                onJockey={(next) => {
                  setLabSearchModal((current) => (current?.lab === "stakes" ? { ...current, jockey: next } : current))
                }}
              />
            ) : null}
            {labSearchModal.lab === "pedigree" ? (
              <PedigreeLab
                kind={labSearchModal.kind}
                name={labSearchModal.name}
                courseKey={labSearchModal.course}
                onKind={(next) => {
                  setLabSearchModal((current) =>
                    current?.lab === "pedigree" ? { ...current, kind: next, name: "", course: "" } : current
                  )
                }}
                onName={(next) => {
                  if (!next) {
                    setLabSearchModal(null)
                    return
                  }
                  setLabSearchModal((current) =>
                    current?.lab === "pedigree" ? { ...current, name: next, course: "" } : current
                  )
                }}
                onCourse={(key) => {
                  setLabSearchModal((current) => (current?.lab === "pedigree" ? { ...current, course: key } : current))
                }}
              />
            ) : null}
          </div>
        </ModalFrame>
      ) : null}
      <SiteFooter />
      <ScrollTopButton />
    </div>
  )
}

function ScrollTopButton() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    let hideTimer: number | null = null

    function onScroll() {
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer)
        hideTimer = null
      }
      if (window.scrollY >= 300) {
        setVisible(true)
        hideTimer = window.setTimeout(() => {
          setVisible(false)
          hideTimer = null
        }, 1800)
      } else {
        setVisible(false)
      }
    }

    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      if (hideTimer !== null) window.clearTimeout(hideTimer)
    }
  }, [])

  return (
    <button
      type="button"
      aria-label="上へ戻る"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      onClick={() => {
        setVisible(false)
        window.scrollTo({ top: 0, behavior: "smooth" })
      }}
      style={{ bottom: "calc(5.5rem + env(safe-area-inset-bottom))" }}
      className={cn(
        "fixed right-3 z-40 flex size-9 cursor-pointer items-center justify-center rounded-full bg-[#1B4332] text-sm text-white shadow-md ring-1 ring-white/40 backdrop-blur-sm transition-opacity duration-300 hover:opacity-100",
        visible ? "opacity-85" : "pointer-events-none opacity-0"
      )}
    >
      ↑
    </button>
  )
}
