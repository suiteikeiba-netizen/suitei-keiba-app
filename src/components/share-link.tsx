export function ShareLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center rounded-full bg-[oklch(0.32_0.055_163)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
    >
      {label}
    </a>
  )
}
