import { type RaceLockStatus } from "@/lib/race-lock"
import { isCompletePassSelection, resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

type ParsedBetLine = {
  title: string
  bodyLines: string[]
  points: string
}

const BET_LINE_PATTERN = /^【([^】]+)】\s*(.+?)\s*[（(](\d+点)[）)]$/
const TRIFECTA_GROUP_PATTERN = /^1着\s*(\d+)\s*・\s*2着\s*(\d+)\s*・\s*3着\s*(.+)$/
const HORSE_LIST_PATTERN = /^\d+(?:,\s*\d+)*$/

function parseHorseColumns(line: string): string[][] | null {
  const parts = line
    .split(/\s*－\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length < 2 || parts.length > 3) return null
  if (!parts.every((part) => HORSE_LIST_PATTERN.test(part))) return null
  return parts.map((part) =>
    part
      .split(/\s*,\s*/)
      .map((num) => num.trim())
      .filter(Boolean),
  )
}

function sameHorseGroup(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  return setA.size === b.length && b.every((horse) => setA.has(horse))
}

function resolveBetTitle(rawTitle: string, bodyLines: string[]): string {
  if (bodyLines.length === 1) {
    const cols = parseHorseColumns(bodyLines[0]!)
    if (cols) {
      if (rawTitle.startsWith("3連複")) {
        if (cols.length === 2) {
          if (cols[0]!.length === 2 && cols[1]!.length >= 1) return "【3連複軸2頭流し】"
          if (cols[0]!.length === 1 && cols[1]!.length >= 2) return "【3連複軸1頭流し】"
        }
        if (cols.length === 3) return "【3連複フォーメーション】"
      }
      if (rawTitle.startsWith("3連単")) {
        if (cols.length === 2 && cols[0]!.length === 1 && cols[1]!.length >= 2) {
          return "【3連単1着流し】"
        }
        if (cols.length === 3) {
          if (cols[0]!.length === 1 && cols[1]!.length >= 2 && sameHorseGroup(cols[1]!, cols[2]!)) {
            return "【3連単1着流し】"
          }
          return "【3連単フォーメーション】"
        }
      }
    }
  }
  return `【${rawTitle}】`
}

function normalizeBetBody(body: string): string {
  return body
    .replace(/\s*[,、]\s*/g, ", ")
    .replace(/\s*[→－-]\s*/g, " － ")
    .replace(/\s{2,}/g, " ")
    .trim()
}

function parseTrifectaGroupLines(body: string): string[] | null {
  const parts = body.split(/\s*／\s*/).filter(Boolean)
  if (parts.length === 0) return null
  const formatted: string[] = []
  for (const part of parts) {
    const match = TRIFECTA_GROUP_PATTERN.exec(part.trim())
    if (!match) return null
    const first = match[1]
    const second = match[2]
    const thirds = match[3]
      .split(/\s*,\s*/)
      .map((num) => num.trim())
      .filter(Boolean)
    if (thirds.length === 0) return null
    formatted.push(`${first} － ${second} － ${thirds.join(", ")}（${thirds.length}点）`)
  }
  return formatted
}

function formatBetBodyLines(title: string, body: string): string[] {
  if (title === "【3連単】") {
    const grouped = parseTrifectaGroupLines(body)
    if (grouped) return grouped
  }
  if (body.includes("／")) {
    const split = body
      .split(/\s*／\s*/)
      .map((part) => part.trim())
      .filter(Boolean)
    if (split.length > 0) return split
  }
  return [body]
}

function parseBetLine(line: string): ParsedBetLine | null {
  const match = BET_LINE_PATTERN.exec(line.trim())
  if (!match) return null
  const rawTitle = match[1]!
  const rawHeading = `【${rawTitle}】`
  const body = normalizeBetBody(match[2]!.trim())
  const bodyLines = formatBetBodyLines(rawHeading, body)
  return {
    title: resolveBetTitle(rawTitle, bodyLines),
    bodyLines,
    points: `（${match[3]}）`,
  }
}

export function StatPlanPanel({
  board,
  loading = false,
  failed = false,
  onRetry,
  gradeLabel = null,
}: {
  board: StatBoard | null
  loading?: boolean
  failed?: boolean
  onRetry?: () => void
  gradeLabel?: string | null
  lockStatus?: RaceLockStatus | null
}) {
  if (!board) {
    return (
      <section
        aria-label="おすすめ買い目プラン"
        className="rounded-2xl border border-[#E2E8E4] bg-white px-3.5 py-4 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5"
      >
        <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3.5 py-3">
          <p className="text-xs font-bold tracking-[0.04em] text-[#975A16]">【おすすめ買い目プラン】</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm leading-6 text-[#4A5568]">
              {failed
                ? "詳細統計の取得が混み合っています（出走表・印・スコアはそのまま閲覧できます）。"
                : loading
                  ? "買い目プランを判定中…"
                  : "買い目プランの取得待ちです。"}
            </p>
            {failed && onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="cursor-pointer rounded-lg border border-[#1B4332]/30 bg-white px-3 py-1 text-xs font-bold text-[#1B4332] hover:bg-[#E8F1EC]"
              >
                買い目プランを再取得
              </button>
            ) : null}
          </div>
        </div>
      </section>
    )
  }

  const selected = resolveStatPlanSelection(board)
  const isDataPass = isCompletePassSelection(selected)
  const isGradedPass = selected.mode === "graded-pass"
  const isGraded = selected.mode === "graded"
  const isKenkon12 = !isDataPass && !isGradedPass && !isGraded && Boolean(board.kenkonTrio12?.active)
  const isKenkon = isKenkon12 || (!isDataPass && !isGradedPass && !isGraded && Boolean(board.upsetSwitch?.active))
  const isFullEvalPass = !isDataPass && !isGradedPass && !selected.plan.active

  const headingTitle = isDataPass
    ? "【見送りレース】"
    : isGradedPass
      ? "【重賞・統計見送り（参考印のみ公開）】"
      : isFullEvalPass
        ? isGraded
          ? "【重賞・全頭評価・見送り】"
          : "【全頭評価・見送り】"
        : isKenkon12
          ? "【AI推奨・乾坤一擲3連複12点】"
          : isKenkon
            ? "【AI推奨・乾坤一擲】"
            : isGraded
              ? "【重賞専用プラン】"
              : "【AI推奨】"

  return (
    <section
      aria-label="おすすめ買い目プラン"
      className="rounded-2xl border border-[#E2E8E4] bg-white px-3.5 py-4 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5"
    >
      <div
        className={cn(
          "overflow-hidden rounded-xl border",
          isDataPass || isGradedPass
            ? "border-[#CBD5CE] bg-[#F8FAFC]"
            : isKenkon
              ? "border-[#C9A3A3] bg-[#FDFBFB]"
              : isGraded
                ? "border-[#1B4332]/40 bg-[#F4F8F5]"
                : "border-[#B7791F]/30 bg-[#F8F9F6]",
        )}
      >
        <div
          className={cn(
            "flex flex-col items-center justify-center gap-1.5 px-3.5 py-2.5 text-center",
            isDataPass
              ? "border-b border-[#CBD5CE] bg-[#334155] text-white"
              : isGradedPass
                ? "border-b border-[#1B4332]/30 bg-[#1E293B] text-[#FEF3C7]"
                : isKenkon
                  ? "border-b border-[#C9A3A3] bg-[#6E2C2C] text-[#FEF3C7]"
                  : isGraded
                    ? "border-b border-[#1B4332]/20 bg-[#1B4332] text-[#FEF3C7]"
                    : "border-b border-[#E2E8E4] bg-[#FDF6E7] text-[#975A16]",
          )}
        >
          <p className="w-full text-base leading-snug font-bold tracking-[0.04em] sm:text-lg">{headingTitle}</p>
          {isGraded && gradeLabel ? (
            <span className="rounded border border-[#FEF3C7]/45 bg-white/10 px-2 py-0.5 text-[11px] leading-none font-bold text-[#FEF3C7]">
              {gradeLabel}
            </span>
          ) : null}
        </div>

        <div className="px-3.5 py-3">
          {isDataPass ? (
            <div className="space-y-1.5">
              {selected.passReason ? (
                <p className="text-xs leading-5 text-[#475569]">{selected.passReason}</p>
              ) : null}
            </div>
          ) : isGradedPass ? (
            <div className="space-y-1.5">
              <p className="text-xs leading-5 text-[#64748B]">
                重賞のため分析用の参考印（◎○▲☆△×）は公開しますが、2区分回収率統計の投資対象からは除外されます。
              </p>
            </div>
          ) : isFullEvalPass ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium leading-5 text-[#475569]">
                【見送り判定・期待値保護】過去5年統計の期待値100%超え買い目条件に未達のため、無駄打ち防止として自動買い目を見送っています。全頭評価の印・15軸データ・お宝バッジは公開していますので、単複等の判断材料にご活用ください。
              </p>
            </div>
          ) : null}

          {!isDataPass && !isGradedPass && selected.plan.active ? (
            <ul className={cn("space-y-2.5", isGraded && "mt-0")}>
              {selected.plan.lines.map((line) => {
                const parsed = parseBetLine(line)
                if (!parsed) {
                  return (
                    <li
                      key={line}
                      className="border-t border-[#E2E8E4]/80 pt-2 text-xs leading-5 font-bold text-[#1B4332] tabular-nums"
                    >
                      {line}
                    </li>
                  )
                }
                const isSanrenpuku = parsed.title.startsWith("【3連複")
                const trioBadgeLabel =
                  !isGraded && isSanrenpuku
                    ? isKenkon12
                      ? "【乾坤一擲・1・2人気切り3連複12点】"
                      : isKenkon
                        ? "【乾坤一擲・中穴軸3連複】"
                        : "【本命軸・王道3連複】"
                    : null
                return (
                  <li key={line}>
                    {trioBadgeLabel ? (
                      <div className="mb-1">
                        <span
                          className={cn(
                            "inline-block rounded px-1.5 py-0.5 text-[10px] leading-none font-bold",
                            isKenkon
                              ? "border border-[#C9A3A3] bg-[#6E2C2C] text-[#FEF3C7]"
                              : "border border-[#1B4332]/25 bg-[#E8F1EC] text-[#1B4332]",
                          )}
                        >
                          {trioBadgeLabel}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-baseline gap-x-1">
                      <span className="text-sm leading-snug font-bold text-[#1B4332]">{parsed.title}</span>
                      <span className="text-xs leading-snug font-medium text-[#4A5568] tabular-nums">{parsed.points}</span>
                    </div>
                    <div className="mt-0.5 space-y-0.5 pl-3 font-mono text-sm leading-snug font-semibold tracking-tight text-[#1A202C] tabular-nums">
                      {parsed.bodyLines.map((row, idx) => (
                        <p key={`${idx}-${row}`} className="break-words">
                          {row}
                        </p>
                      ))}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : null}

          <p className="mt-2.5 border-t border-[#E2E8E4]/80 pt-2 text-[11px] leading-5 text-[#64748B]">
            【回収率100%超え限定ルール】過去5年検証（未知期間含む）で回収率100%超えが実証された条件（重賞単勝1点・中穴ワイド1〜2点・馬連3点・馬単3点・お宝3連複3点・1・2人気切り乾坤一擲3連複12点）のみ買い目を自動出力します。3連単は資金効率とリスク管理のため自動出力から除外しています。
          </p>
        </div>
      </div>
    </section>
  )
}
