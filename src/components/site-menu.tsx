import Link from "next/link"

const linkClass = {
  lab: "rounded-full border border-[#1B4332]/25 bg-[#1B4332] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#143527]",
  blog: "rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/95 ring-1 ring-white/45",
}

export function SiteMenu({ current }: { current: "lab" | "blog" }) {
  return (
    <nav aria-label="サイトメニュー" className={current === "blog" ? "mt-2 flex flex-wrap gap-2" : "flex shrink-0 flex-wrap gap-2"}>
      {current === "lab" ? (
        <Link href="/blog" className={linkClass.lab}>
          公式ブログ
        </Link>
      ) : (
        <Link href="/#data-search" scroll={false} className={linkClass.blog}>
          データラボへ戻る
        </Link>
      )}
    </nav>
  )
}
