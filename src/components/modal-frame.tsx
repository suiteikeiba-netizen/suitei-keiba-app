"use client"

import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** スマホは下端寄せ。長い中身でも上のグレーは約 20px に収まる。 */
export const modalOverlayClass = "fixed inset-0 flex items-end justify-center p-0 sm:items-center sm:p-4"

export const modalPanelClass =
  "relative z-10 flex w-full max-h-[calc(100dvh-1.25rem)] flex-col overflow-hidden overscroll-contain rounded-t-2xl sm:max-h-[min(92dvh,calc(100dvh-2rem))] sm:rounded-2xl"

/** タイトルと閉じるボタンの行。中身をスクロールしても画面外へ出さない。 */
export const modalHeaderClass = "sticky top-0 z-20 shrink-0"

/** flex-1（basis 0）だと親が高さ未確定のとき中身が潰れる。basis auto で内容分の高さを取り、max-height 超過時だけ縮めてスクロールする。 */
export const modalBodyClass = "min-h-0 flex-auto overflow-y-auto overscroll-contain"

export function ModalFrame({
  labelledBy,
  label,
  onClose,
  zClassName = "z-50",
  backdropClassName = "bg-black/50 backdrop-blur-xs",
  panelClassName,
  children,
}: {
  labelledBy?: string
  label?: string
  onClose: () => void
  zClassName?: string
  backdropClassName?: string
  panelClassName?: string
  children: ReactNode
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      className={cn(modalOverlayClass, zClassName)}
    >
      <button type="button" aria-label="閉じる" className={cn("absolute inset-0", backdropClassName)} onClick={onClose} />
      <div className={cn(modalPanelClass, panelClassName)} onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}
