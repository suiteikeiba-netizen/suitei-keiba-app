import Link from "next/link"

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-[#E2E8E4] bg-white">
      <div className="mx-auto flex max-w-7xl justify-center px-4 py-3.5 sm:px-6 lg:px-8">
        <Link href="/blog" className="text-xs font-bold text-[#1B4332] transition-colors hover:text-[#B7791F] hover:underline">
          公式ブログ
        </Link>
      </div>
    </footer>
  )
}
