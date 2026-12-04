import type { ConfirmedPayout } from "@/lib/upcoming"

/** 確定払戻。データが無いレースでは何も描かない。 */
export function ConfirmedPayouts({ tickets }: { tickets: ConfirmedPayout[] | null }) {
  if (!tickets || tickets.length === 0) return null
  return (
    <section className="relative rounded-xl border border-[#C4A15A]/45 bg-[#0E1C16] px-3.5 pt-5 pb-3">
      <h3 className="absolute top-0 left-3 -translate-y-1/2 rounded-sm border border-[#F3E2A8]/45 bg-[#07140F] px-2.5 py-1 text-xs font-medium tracking-[0.08em] text-[#F3E2A8]">
        確定払戻金
      </h3>
      <ul className="divide-y divide-[#F3E2A8]/15">
        {tickets.map((item, index) => (
          <li
            key={`${item.type}-${item.combo}-${index}`}
            className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto_2.75rem] items-baseline gap-x-2 py-1.5 text-xs"
          >
            <span className="font-medium text-[#F3E2A8]">{item.type}</span>
            <span className="truncate tabular-nums text-[#F7F4EA]">{item.combo}</span>
            <span className="text-right tabular-nums text-[#F7F4EA]">{item.payout.toLocaleString("ja-JP")}円</span>
            <span className="text-right tabular-nums text-[#F3E2A8]/80">{item.popularity ? `${item.popularity}人気` : "—"}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
