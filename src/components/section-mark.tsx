import type { ReactNode } from "react"
import { infoBadgeClass } from "@/components/chrome"
import { cn } from "@/lib/utils"

export function AccentTitle({
  title,
  eyebrow,
  description,
  className,
  titleClassName,
  as = "h2",
}: {
  title: string
  eyebrow?: string
  description?: string
  className?: string
  titleClassName?: string
  as?: "h2" | "span"
}) {
  const Title = as
  return (
    <div className={cn("flex min-w-0 items-stretch gap-3", className)}>
      <span aria-hidden className="w-1 shrink-0 self-stretch rounded-full bg-[#B7791F]" />
      <div className="min-w-0">
        {eyebrow ? <p className="text-xs font-semibold tracking-[0.16em] text-[#B7791F]">{eyebrow}</p> : null}
        <Title className={cn("font-heading text-xl leading-snug text-[#1A202C]", titleClassName)}>{title}</Title>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
    </div>
  )
}

export function BubbleHeading({ children }: { children: ReactNode }) {
  return <h3 className="bubble-heading">{children}</h3>
}

export function ScrollHint() {
  return (
    <p className={cn(infoBadgeClass, "md:hidden")}>
      <span aria-hidden>⇄</span>
      横にスクロールできます
    </p>
  )
}
