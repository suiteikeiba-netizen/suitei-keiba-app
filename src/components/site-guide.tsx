import Link from "next/link"

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-foreground/8 bg-card">
      <div className="mx-auto flex max-w-7xl justify-center px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/blog" className="text-xs font-semibold text-[#F3E2A8] hover:underline">
          公式ブログ
        </Link>
      </div>
    </footer>
  )
}
