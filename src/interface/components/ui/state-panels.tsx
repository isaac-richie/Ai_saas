import { ReactNode } from "react"
import { AlertTriangle, Inbox, Loader2 } from "@/interface/components/ui/icons"
import { CinematicSkeleton } from "@/interface/components/ui/CinematicSkeleton"

interface StatePanelProps {
  title: string
  description: string
  action?: ReactNode
  icon?: ReactNode
  compact?: boolean
}

export function EmptyStatePanel({ title, description, action, icon, compact = false }: StatePanelProps) {
  return (
    <div className={`lux-rise rounded-[20px] bg-ground-1 text-center ${compact ? "p-5" : "p-10"}`}>
      <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-ground-2 text-ink-2">{icon || <Inbox className="h-5 w-5" />}</div>
      <h3 className="mt-4 text-[15px] font-medium tracking-tight text-ink-1">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-sm text-[14px] leading-relaxed text-quiet">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

export function ErrorStatePanel({ title, description, action, icon, compact = false }: StatePanelProps) {
  return (
    <div className={`lux-rise rounded-[20px] bg-ground-1 text-center ${compact ? "p-5" : "p-8"}`}>
      <div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-red-500/15 text-red-200">{icon || <AlertTriangle className="h-5 w-5" />}</div>
      <h3 className="mt-3 text-[16px] text-ink-1">{title}</h3>
      <p className="mt-1 text-[14px] text-quiet">{description}</p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  )
}

export function LoadingStatePanel({ title = "Loading", description = "Preparing workspace...", compact = false }: { title?: string; description?: string; compact?: boolean }) {
  return (
    <div className={`lux-fade rounded-[20px] bg-ground-1 text-center ${compact ? "p-5" : "p-8"}`}>
      <Loader2 className="mx-auto h-5 w-5 animate-spin text-gold-400" />
      <h3 className="mt-3 text-[16px] text-ink-1">{title}</h3>
      <p className="mt-1 text-[14px] text-quiet">{description}</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <CinematicSkeleton className="h-16" />
        <CinematicSkeleton className="h-16" />
        <CinematicSkeleton className="h-16" />
      </div>
    </div>
  )
}
