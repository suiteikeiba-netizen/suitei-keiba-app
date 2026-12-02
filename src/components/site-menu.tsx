import Link from "next/link"

const linkClass = "rounded-full px-3.5 py-1.5 text-xs font-bold text-[#F3E2A8] ring-1 ring-[#D4AF37]/55"

export function SiteMenu({ current }: { current: "lab" | "blog" }) {
  return (
    <nav aria-label="サイトメニュー" className="mt-3 flex flex-wrap gap-2">
      {current === "lab" ? (
        <Link href="/blog" className={linkClass}>
          公式ブログ
        </Link>
      ) : (
        <Link href="/" className={linkClass}>
          データラボへ戻る
        </Link>
      )}
    </nav>
  )
}
