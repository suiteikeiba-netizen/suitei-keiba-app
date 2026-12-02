import Link from "next/link"
import { cn } from "@/lib/utils"

export function SiteMenu({ current }: { current: "lab" | "blog" }) {
  return (
    <nav aria-label="サイトメニュー" className="mt-3 flex flex-wrap gap-2">
      <Link
        href="/"
        className={cn(
          "rounded-full px-3.5 py-1.5 text-xs font-bold",
          current === "lab" ? "bg-[#D4AF37] text-[#1C1408]" : "text-[#F3E2A8] ring-1 ring-[#D4AF37]/55"
        )}
      >
        データラボ
      </Link>
      <Link
        href="/blog"
        className={cn(
          "rounded-full px-3.5 py-1.5 text-xs font-bold",
          current === "blog" ? "bg-[#D4AF37] text-[#1C1408]" : "text-[#F3E2A8] ring-1 ring-[#D4AF37]/55"
        )}
      >
        公式ブログ
      </Link>
    </nav>
  )
}
