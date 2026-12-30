"use client"

import { Microphone } from "@phosphor-icons/react"
import { cn } from "@/core/utils"
import { useTalk } from "./talk"

/** Starts Visio listening from inside the page. Hidden where Visio isn't available. */
export function TalkButton({ className }: { className?: string }) {
  const talk = useTalk()
  if (!talk) return null
  return (
    <button type="button" data-visio-talk onClick={talk}
      className={cn("inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-[14px] text-gold-300 transition-colors hover:bg-white/[0.06] hover:text-gold-100", className)}>
      <Microphone className="size-[18px]" weight="fill" aria-hidden />
      <span className="max-[359px]:sr-only">Talk<span className="max-sm:sr-only"> to Visio</span></span>
    </button>
  )
}
