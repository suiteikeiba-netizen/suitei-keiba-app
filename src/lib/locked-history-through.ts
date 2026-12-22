/** この日以前は確定ロック履歴扱い。card API・warmup・fast 取得で同一値を参照する。 */
export const LOCKED_HISTORY_THROUGH = "2026-12-20"

export function isOpenMeetingCalendarDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date > LOCKED_HISTORY_THROUGH
}