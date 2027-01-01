import Image from "next/image"
import { cn } from "@/core/utils"

export function AnimatedBrandMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-xl border border-gold-300/25 bg-black ring-1 ring-white/5",
        className
      )}
      role="img"
      aria-label="Visiowave"
    >
      <Image
        src="/visiowave-icon.jpeg"
        alt=""
        fill
        sizes="48px"
        priority
        className="scale-[1.5] object-cover"
      />
      <span className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.2),transparent_34%)]" />
    </span>
  )
}
