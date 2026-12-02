import Link from "next/link"

const linkClass = {
  lab: "rounded-full px-3.5 py-1.5 text-xs font-bold text-[#F3E2A8] ring-1 ring-[#D4AF37]/55",
  blog: "rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-bold text-white shadow-[0_1px_2px_rgba(7,20,15,0.35)] ring-1 ring-white/80",
}

export function SiteMenu({ current }: { current: "lab" | "blog" }) {
  return (
    <nav aria-label="サイトメニュー" className="mt-3 flex flex-wrap gap-2">
      {current === "lab" ? (
        <Link href="/blog" className={linkClass.lab}>
          公式ブログ
        </Link>
      ) : (
        <Link href="/" className={linkClass.blog}>
          データラボへ戻る
        </Link>
      )}
    </nav>
  )
}
