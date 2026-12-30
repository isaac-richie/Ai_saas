import type { ReactNode } from "react"
import Link from "next/link"
import { BillingSnapshot } from "@/core/services/billing"
import { Card, CardContent, CardHeader, CardTitle } from "@/interface/components/ui/card"

function usageLabel(used: number, max: number | null) {
  if (max == null) return `${used} used · unlimited`
  return `${used}/${max}`
}

function usagePercent(used: number, max: number | null) {
  if (max == null) return null
  if (max <= 0) return 0
  return Math.min(100, Math.round((used / max) * 100))
}

/** One line of the plan. A bar shows only where there is a limit to run into. */
function PlanRow({ label, value, percent = null, note }: { label: string; value: ReactNode; percent?: number | null; note?: string | null }) {
  return (
    <div className="border-b border-white/10 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <dt className="text-quiet">{label}</dt>
        <dd className="tabular-nums text-ink-1">{value}</dd>
      </div>
      {percent != null && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gold-400" style={{ width: `${percent}%` }} />
        </div>
      )}
      {note && <p className="mt-2 text-[13px] text-quiet">{note}</p>}
    </div>
  )
}

export function BillingPlanCard({
  billing,
  checkoutUrl,
}: {
  billing: BillingSnapshot
  checkoutUrl?: string
}) {
  const isPro = billing.planCode === "studio_pro"

  return (
    <Card data-reveal="card" className="border-0 text-white">
      <CardHeader>
        <CardTitle className="text-[20px]">{billing.planName}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="border-t border-white/10 text-[15px]">
          {billing.beta && (
            <PlanRow
              label="Beta videos"
              value={
                <>
                  {billing.beta.unlimited ? "Unlimited" : `${billing.beta.unitsLeft} of ${billing.beta.unitsGiven} left`}
                  {!billing.beta.unlimited && billing.beta.dailyCap != null && (
                    <span className="text-quiet"> · {billing.beta.todayCount} of {billing.beta.dailyCap} used today</span>
                  )}
                  {billing.beta.paused && <span className="text-red-200"> · Paused for now</span>}
                </>
              }
              percent={billing.beta.unlimited ? null : billing.beta.unitsGiven ? Math.round((billing.beta.unitsLeft / billing.beta.unitsGiven) * 100) : 0}
              note={billing.beta.unlimited ? null : `One generation covers up to 10 seconds of video. Failed ones are given back.${billing.beta.dailyCap != null ? " The daily count resets at midnight UTC." : ""}`}
            />
          )}
          {/* During the beta the balance above is the limit that applies to videos. */}
          {!billing.beta && (
            <PlanRow
              label="Quick videos"
              value={usageLabel(billing.fastVideoGenerationsUsed, billing.maxFastVideoGenerations)}
              percent={usagePercent(billing.fastVideoGenerationsUsed, billing.maxFastVideoGenerations)}
            />
          )}
          <PlanRow
            label="Scene Studio"
            value={usageLabel(billing.studioGenerationsUsed, billing.maxStudioGenerations)}
            percent={usagePercent(billing.studioGenerationsUsed, billing.maxStudioGenerations)}
          />
          <PlanRow label="Projects" value={billing.maxProjects == null ? "Unlimited" : `Up to ${billing.maxProjects}`} />
        </dl>

        {/* The beta has no payments: no upgrade offer while the beta balance applies. */}
        {!isPro && !billing.beta && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gold-400/10 p-4">
            <p className="text-sm text-gold-100">
              Upgrade to Studio Pro for unlimited Scene Studio and Quick video generations.
            </p>
            {checkoutUrl ? (
              <Link
                href={checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-xl bg-gold-400 px-5 text-[14px] font-semibold text-on-gold"
              >
                Upgrade
              </Link>
            ) : (
              <span className="text-xs text-gold-100/80">Upgrades open soon.</span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
