"use client"

import { useEffect, useState } from "react"
import { buildAdminWeekdayXPost, resolveAdminPostDay, type AdminPostDay } from "@/lib/admin-weekday-x"

export function AdminWeekdayXPost() {
  const [day, setDay] = useState<AdminPostDay | null>(null)

  useEffect(() => {
    const sync = () => {
      setDay(resolveAdminPostDay(window.location.search, new Date()))
    }
    sync()
    const timer = window.setInterval(sync, 15_000)
    window.addEventListener("popstate", sync)
    document.addEventListener("visibilitychange", sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("popstate", sync)
      document.removeEventListener("visibilitychange", sync)
    }
  }, [])

  if (!day) return null

  const config = buildAdminWeekdayXPost(day)

  return (
    <section
      aria-label="管理者限定X投稿パネル"
      className="mx-auto w-full max-w-7xl px-3.5 pt-3 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#B7791F]/45 bg-[#FDF6E7] px-4 py-3 text-[#1B4332] shadow-[0_2px_12px_rgba(27,67,50,0.08)] sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-md bg-[#1B4332] px-2 py-0.5 text-[11px] font-bold tracking-wide text-[#FDF6E7]">
              {config.badge}
            </span>
            <span className="text-[11px] font-semibold text-[#975A16]">
              {config.deadlineNote}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#2D3748]">
            {config.description}
          </p>
        </div>
        <a
          href={config.intentUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-[#B7791F]/60 bg-[#1B4332] px-4 py-2 text-xs font-bold text-[#FDF6E7] shadow-xs transition-colors hover:bg-[#143527] sm:text-sm"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-4 shrink-0 fill-current text-[#D4AF37]"
          >
            <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
          </svg>
          <span>{config.buttonLabel}</span>
        </a>
      </div>
    </section>
  )
}
