import { formatJstTimeHHMM, type RaceLockStatus } from "@/lib/race-lock"
import { isCompletePassSelection, resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

export function StatPlanPanel({
  board,
  loading = false,
  failed = false,
  onRetry,
  gradeLabel = null,
  lockStatus = null,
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
        ? "【乾坤一擲プラン（穴馬狙い・3区分統計対象）】"
        : isGraded
          ? "【重賞専用プラン（3区分統計対象）】"
          : "【AI推奨・最適買い目プラン（3区分統計対象）】"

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
          {isKenkonHit ? (
            <span className="shrink-0 rounded border border-[#FDE68A]/70 bg-[#7F1D1D] px-2 py-0.5 text-[11px] leading-none font-bold text-[#FEF3C7]">
              乾坤一擲区分
            </span>
          ) : null}
          {isDataPass ? (
            <span className="shrink-0 rounded border border-white/30 bg-white/10 px-2 py-0.5 text-[11px] leading-none font-bold text-white">
              【データ見送り対象】
            </span>
          ) : null}
        </div>

        <div className="px-3.5 py-3">
          {lockStatus ? (() => {
            const lockedTime =
              lockStatus.timeLabel ||
              formatJstTimeHHMM(lockStatus.lockCutoffAt) ||
              formatJstTimeHHMM(lockStatus.timestampAt)
            const cutoffTime = formatJstTimeHHMM(lockStatus.lockCutoffAt) || "発走10分前"
            return (
              <p
                className={cn(
                  "mb-2 inline-flex max-w-full flex-wrap items-center rounded-lg border px-2.5 py-1 text-xs leading-5 font-bold tabular-nums",
                  lockStatus.locked
                    ? "border-red-300 bg-red-50 text-red-700 font-bold"
                    : "border-amber-300 bg-amber-50 text-amber-800"
                )}
              >
                {lockStatus.locked
                  ? `【印・買い目固定済】${lockedTime ? `${lockedTime}確定` : "確定"}（発走10分前オッズ基準・以降変更なし）`
                  : `【仮オッズ連動中】発走10分前（${cutoffTime}）に最終ロック`}
              </p>
            )
          })() : null}
          {isKenkonHit ? (
            <p className="inline-flex items-center rounded-md border border-[#991B1B]/30 bg-[#FEF2F2] px-2.5 py-1 text-xs font-bold text-[#991B1B]">
              この買い目は「乾坤一擲」区分の買い目です
            </p>
          ) : null}

          {selected.upsetReasons.length > 0 ? (
            <p className={cn("text-xs leading-5 font-bold text-[#7F1D1D]", isKenkonHit && "mt-2")}>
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
            <ul className="mt-2.5 space-y-1.5">
              {selected.plan.lines.map((line) => (
                <li
                  key={line}
                  className={cn(
                    "text-sm leading-6 font-bold",
                    isKenkonHit ? "text-[#7F1D1D]" : "text-[#1B4332]",
                  )}
                >
                  {line}
                </li>
              ))}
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
