import { type RaceLockStatus } from "@/lib/race-lock"
import { isCompletePassSelection, resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

type ParsedBetLine = {
  title: string
  bodyLines: string[]
  points: string
}

const BET_LINE_PATTERN = /^【([^】]+)】\s*(.+?)\s*[（(](\d+点)[）)]$/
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

function resolveBetTitle(rawTitle: string, bodyLines: string[]): string {
  if (bodyLines.length === 1) {
    const cols = parseHorseColumns(bodyLines[0]!)
    if (cols && rawTitle.startsWith("3連複")) {
      if (cols.length === 2) {
        if (cols[0]!.length === 2 && cols[1]!.length >= 1) return "【3連複軸2頭流し】"
        if (cols[0]!.length === 1 && cols[1]!.length >= 2) return "【3連複軸1頭流し】"
      }
      if (cols.length === 3) return "【3連複フォーメーション】"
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

function formatBetBodyLines(_title: string, body: string): string[] {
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

function formatRuleNoteToReadableReason(note: string): string {
  const trimmed = note.trim()
  if (!trimmed) return ""
  return trimmed
}

function resolveBetSelectionReasons(
  summary: string | undefined,
  isLegacyLocked2026: boolean
): string[] {
  const raw = (summary ?? "").trim()
  if (isLegacyLocked2026) {
    if (raw) return [raw]
    return ["2026年12月開催当時の旧ロジック確定ロック買い目です。"]
  }
  const stripped = raw
    .replace(/^【確実性ガード通過[^】]*】\s*/, "")
    .replace(/^【回収率100%超え限定出力】\s*/, "")
    .trim()
  if (stripped) {
    const parts = stripped
      .split(/\s*／\s*/)
      .map(formatRuleNoteToReadableReason)
      .filter(Boolean)
    if (parts.length > 0) return parts
  }
  return ["過去5年実測および直近2年（OOS）で回収率102%以上・トリム回収率98%以上を満たした確実性条件に合致したため買い目を出力"]
}

export function StatPlanPanel({
  board,
  loading = false,
  failed = false,
  onRetry,
  gradeLabel = null,
  lockStatus = null,
  raceDate = null,
}: {
  board: StatBoard | null
  loading?: boolean
  failed?: boolean
  onRetry?: () => void
  gradeLabel?: string | null
  lockStatus?: RaceLockStatus | null
  raceDate?: string | null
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
  const isFullEvalPass = !isDataPass && !isGradedPass && !selected.plan.active
  const isLegacyLocked2026 = Boolean(lockStatus?.locked && raceDate && raceDate <= "2026-12-31")
  const isCertaintyPlan =
    !isLegacyLocked2026 &&
    Boolean(selected.plan.active && selected.plan.summary.includes("【確実性ガード通過"))
  const selectionReasons = !isDataPass && !isGradedPass && selected.plan.active
    ? resolveBetSelectionReasons(selected.plan.summary, isLegacyLocked2026)
    : []

  const headingTitle = isDataPass
    ? "【見送りレース】"
    : isGradedPass
      ? "【重賞・統計見送り（参考印のみ公開）】"
      : isFullEvalPass
        ? isGraded
          ? "【重賞・全頭評価・見送り】"
          : "【全頭評価・見送り】"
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
            <div className="space-y-1.5 rounded-lg border border-[#DCE4DE] bg-white/80 px-3 py-2.5">
              <p className="text-xs font-bold text-[#334155]">【見送り判定・期待値保護】</p>
              <p className="text-xs leading-5 text-[#475569]">
                過去5年統計の回収率100%超え買い目条件に未達のため、無駄打ち防止として自動買い目を見送っています。全頭評価の印・15軸データ・お宝バッジは公開していますので、単複等の判断材料にご活用ください。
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
                const isTripleTicket =
                  parsed.title.startsWith("【3連複") || parsed.title.startsWith("【3連単")
                const showKenkonBadge = isCertaintyPlan && isTripleTicket
                return (
                  <li key={line}>
                    {showKenkonBadge ? (
                      <div className="mb-1">
                        <span className="inline-block rounded border border-[#C9A3A3] bg-[#6E2C2C] px-2 py-0.5 text-[11px] leading-none font-bold tracking-[0.04em] text-[#FEF3C7]">
                          乾坤一擲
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

          {!isDataPass && !isGradedPass && selected.plan.active && selectionReasons.length > 0 ? (
            <div className="mt-3 rounded-lg border border-[#1B4332]/20 bg-white/90 px-3 py-2">
              <p className="text-[11px] font-bold text-[#1B4332]">【今回の買い目選定理由】</p>
              <ul className="mt-1 space-y-0.5 text-xs leading-5 text-[#1A202C]">
                {selectionReasons.map((reason) => (
                  <li key={reason}>・{reason}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {isLegacyLocked2026 ? (
            <p className="mt-2.5 border-t border-[#E2E8E4]/80 pt-2 text-[11px] leading-5 text-[#64748B]">
              ※2026年12月開催の旧ロジック確定ロック記録です（2027年1月4日開幕より回収率100%超え限定新ロジックへ移行）
            </p>
          ) : (
            <p className="mt-2.5 border-t border-[#E2E8E4]/80 pt-2 text-[11px] leading-5 text-[#64748B]">
              【確実性ガード限定ルール】8舞台ゼロベースモデルと新波乱度判定に基づき、過去5年実測および直近2年（OOS）の双方で回収率102%以上・上位1%配当除外トリム回収率98%以上を満たした該当券種（単勝・複勝・ワイド・馬連・馬単・3連複・3連単）のみをすべて自動出力します。根拠ある3連系（3連複・3連単）買い目には「乾坤一擲」バッジを表示し、非該当レースは見送りとなります。
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
