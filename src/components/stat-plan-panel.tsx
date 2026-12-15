import { type RaceLockStatus } from "@/lib/race-lock"
import { isCompletePassSelection, resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

type ParsedBetLine = {
  title: string
  body: string
  points: string
}

const BET_LINE_PATTERN = /^【([^】]+)】\s*(.+?)\s*[（(](\d+点)[）)]$/

function parseBetLine(line: string): ParsedBetLine | null {
  const match = BET_LINE_PATTERN.exec(line.trim())
  if (!match) return null
  return {
    title: `【${match[1]}】`,
    body: match[2].trim(),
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
                  ? "波乱スイッチ・買い目プランを判定中…"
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
  const isKenkonHit = selected.mode === "kenkon"
  const isDataPass = isCompletePassSelection(selected)
  const isGradedPass = selected.mode === "graded-pass"
  const isGraded = selected.mode === "graded"

  const headingTitle = isDataPass
    ? "【データ見送りレース（印・買い目なし）】"
    : isGradedPass
      ? "【重賞・統計見送り（参考印のみ公開）】"
      : isKenkonHit
        ? "【乾坤一擲】"
        : isGraded
          ? "【重賞専用】"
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
            : isKenkonHit
              ? "border-2 border-[#B7791F] bg-gradient-to-br from-[#FEF2F2] via-[#FDF6E7] to-[#FEF3C7]"
              : isGraded
                ? "border-[#1B4332]/40 bg-[#F4F8F5]"
                : "border-[#B7791F]/30 bg-[#F8F9F6]",
        )}
      >
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5",
            isDataPass
              ? "border-b border-[#CBD5CE] bg-[#334155] text-white"
              : isGradedPass
                ? "border-b border-[#1B4332]/30 bg-[#1E293B] text-[#FEF3C7]"
                : isKenkonHit
                  ? "border-b border-[#B7791F]/40 bg-[#991B1B] text-[#FEF3C7]"
                  : isGraded
                    ? "border-b border-[#1B4332]/20 bg-[#1B4332] text-[#FEF3C7]"
                    : "border-b border-[#E2E8E4] bg-[#FDF6E7] text-[#975A16]",
          )}
        >
          <p className="text-xs leading-snug font-bold tracking-[0.04em] sm:text-sm">{headingTitle}</p>
          {(isGraded || isGradedPass) && gradeLabel ? (
            <span className="shrink-0 rounded border border-[#FEF3C7]/45 bg-white/10 px-2 py-0.5 text-[11px] leading-none font-bold text-[#FEF3C7]">
              {gradeLabel}
            </span>
          ) : null}
          {isDataPass ? (
            <span className="shrink-0 rounded border border-white/30 bg-white/10 px-2 py-0.5 text-[11px] leading-none font-bold text-white">
              【データ見送り対象】
            </span>
          ) : null}
        </div>

        <div className="px-3.5 py-3">
          {selected.upsetReasons.length > 0 ? (
            <p className="text-xs leading-5 font-bold text-[#7F1D1D]">
              波乱スイッチON根拠：{selected.upsetReasons.join(" ／ ")}
            </p>
          ) : null}

          {isDataPass ? (
            <div className="space-y-1.5">
              <p className="text-sm leading-6 font-bold text-[#1E293B]">
                新馬・障害または期待値不足のため購入を見送ります
              </p>
              {selected.passReason ? (
                <p className="text-xs leading-5 text-[#475569]">見送り根拠：{selected.passReason}</p>
              ) : null}
              <p className="text-xs leading-5 text-[#64748B]">
                ※印（◎○▲☆△×）は全馬「－」とし、3区分回収率統計の投資対象からも完全除外されます。
              </p>
            </div>
          ) : isGradedPass ? (
            <div className="space-y-1.5">
              <p className="text-sm leading-6 font-bold text-[#1E293B]">
                【重賞・統計見送り（参考印のみ公開）】
              </p>
              {selected.passReason ? (
                <p className="text-xs leading-5 text-[#475569]">統計見送り根拠：{selected.passReason}</p>
              ) : null}
              <p className="text-xs leading-5 text-[#64748B]">
                ※平地重賞のため分析用の参考印（◎○▲☆△×）は公開しますが、3区分回収率統計の投資対象からは除外されます。
              </p>
            </div>
          ) : selected.plan.summary ? (
            <p className="mt-1.5 text-sm leading-6 font-semibold text-[#1A202C]">{selected.plan.summary}</p>
          ) : null}

          {!isDataPass && !isGradedPass && selected.plan.active ? (
            <ul className="mt-3 space-y-2.5">
              {selected.plan.lines.map((line) => {
                const parsed = parseBetLine(line)
                if (!parsed) {
                  return (
                    <li
                      key={line}
                      className={cn(
                        "border-t pt-2 text-xs leading-5 font-bold tabular-nums",
                        isKenkonHit
                          ? "border-[#B7791F]/25 text-[#7F1D1D]"
                          : "border-[#E2E8E4]/80 text-[#1B4332]",
                      )}
                    >
                      {line}
                    </li>
                  )
                }
                return (
                  <li key={line}>
                    <div className="flex flex-wrap items-baseline gap-x-1">
                      <span
                        className={cn(
                          "text-sm leading-snug font-bold",
                          isKenkonHit ? "text-[#7F1D1D]" : "text-[#1B4332]",
                        )}
                      >
                        {parsed.title}
                      </span>
                      <span
                        className={cn(
                          "text-xs leading-snug font-medium tabular-nums",
                          isKenkonHit ? "text-[#991B1B]/80" : "text-[#4A5568]",
                        )}
                      >
                        {parsed.points}
                      </span>
                    </div>
                    <p
                      className={cn(
                        "mt-0.5 pl-3 font-mono text-sm leading-snug font-semibold tracking-tight tabular-nums break-words",
                        isKenkonHit ? "text-[#7F1D1D]" : "text-[#1A202C]",
                      )}
                    >
                      {parsed.body}
                    </p>
                  </li>
                )
              })}
            </ul>
          ) : null}

          {board.baseline.value !== null ? (
            <p
              className="mt-2.5 border-t border-[#E2E8E4]/80 pt-1.5 text-[11px] leading-5 text-[#4A5568]"
              title={board.baseline.label}
            >
              基準指数：{board.baseline.value}（{board.baseline.label}）
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
