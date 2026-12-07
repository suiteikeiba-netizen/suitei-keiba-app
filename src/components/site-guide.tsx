import Link from "next/link"

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-[#C9A85C]/30 bg-gradient-to-b from-[#163829]/95 to-[#0D2118]/95">
      <div className="mx-auto flex max-w-7xl justify-center px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/blog" className="text-xs font-semibold text-[#F3E2A8] hover:underline">
          公式ブログ
        </Link>
      </div>
    </footer>
  )
}
