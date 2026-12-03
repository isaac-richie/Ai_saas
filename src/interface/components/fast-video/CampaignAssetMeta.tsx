"use client"

import { Check, Flag, Lock, Package, ShieldAlert, UserRound } from "@/interface/components/ui/icons"
import { applicableQualityChecks, labelledCampaignReferences, type CampaignReferences, type QualityFlags } from "@/core/validation/campaign-references"

/**
 * Per-asset campaign details: which locks were active, the generation
 * settings, and the review checklist. Checks are recorded by the reviewer;
 * this does not claim automated verification.
 */
export function CampaignAssetMeta({ references, characterReferenceId, productReferenceId, completed, flags, onFlag, requireBrandSafety = false, onApproveBrandSafety }: {
  references: CampaignReferences
  characterReferenceId?: string | null
  productReferenceId?: string | null
  completed: boolean
  flags: QualityFlags
  onFlag: (checkId: string, value: "pass" | "flag") => void
  /** Reference campaigns: Use / Add wait for a human brand-safety review. */
  requireBrandSafety?: boolean
  onApproveBrandSafety?: () => void
}) {
  const brandSafe = flags.no_competitor_logos === "pass" && flags.no_unapproved_claims === "pass"
  // An asset records its first character and product; if those changed since, its badges would mislead.
  const characterActive = Boolean(references.character || references.character2) && (!characterReferenceId || characterReferenceId === (references.character ?? references.character2)?.id)
  const productActive = Boolean(references.product || references.product2) && (!productReferenceId || productReferenceId === (references.product ?? references.product2)?.id)
  const badges = labelledCampaignReferences(references).filter(({ ref }) => ref.type === "character" ? characterActive : productActive)
  const checks = applicableQualityChecks({
    ...references,
    character: characterActive ? references.character : null, character2: characterActive ? references.character2 : null,
    product: productActive ? references.product : null, product2: productActive ? references.product2 : null,
  })
  const flagged = checks.filter((check) => flags[check.id] === "flag").length
  const reviewed = checks.filter((check) => flags[check.id]).length

  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex flex-wrap items-center gap-1 empty:hidden">
        {badges.map(({ label, ref }) => {
          if (ref.type === "character") {
            const locked = ref.locks.identity
            return (
              <span key={label} title={label} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${locked ? "bg-gold-400/15 text-gold-100" : "border border-line text-[#a3a59a]"}`}>
                <UserRound className="h-2.5 w-2.5" />{label} · {ref.name}{locked ? <Lock className="h-2.5 w-2.5" /> : null}
              </span>
            )
          }
          const locked = ref.locks.shape && ref.locks.logoText
          return (
            <span key={label} title={label} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${locked ? "bg-gold-400/15 text-gold-100" : "border border-amber-300/30 text-amber-100"}`}>
              <Package className="h-2.5 w-2.5" />{label} · {ref.name}{locked ? <Lock className="h-2.5 w-2.5" /> : " · unlocked"}
            </span>
          )
        })}
      </div>
      {completed && requireBrandSafety && !brandSafe ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/30 bg-amber-300/[0.06] px-2.5 py-1.5 text-[10.5px] text-amber-100">
          <span className="flex items-center gap-1.5"><ShieldAlert className="h-3 w-3" />Check for competitor logos and unapproved claims before using this ad.</span>
          {onApproveBrandSafety ? <button type="button" onClick={onApproveBrandSafety} className="rounded-full bg-gold-300 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1a160e] transition hover:bg-gold-200">Looks brand-safe</button> : null}
        </div>
      ) : null}
      {completed ? (
        <details className="rounded-lg border border-line bg-black/20 px-2.5 py-1.5">
          <summary className="flex cursor-pointer select-none items-center justify-between text-[10.5px] text-[#c8c3b3]">
            <span className="flex items-center gap-1.5"><ShieldAlert className="h-3 w-3 text-gold-400" />Review before publishing</span>
            <span className={flagged ? "text-amber-200" : "text-[#8f9086]"}>{flagged ? `${flagged} flagged` : `${reviewed}/${checks.length} checked`}</span>
          </summary>
          <ul className="mt-2 space-y-1">
            {checks.map((check) => (
              <li key={check.id} className="flex items-center justify-between gap-2 text-[10.5px] text-[#a3a59a]">
                <span className={flags[check.id] === "flag" ? "text-amber-100" : undefined}>{check.label}</span>
                <span className="flex shrink-0 gap-1">
                  <button type="button" aria-pressed={flags[check.id] === "pass"} aria-label={`${check.label}: passes`} onClick={() => onFlag(check.id, "pass")}
                    className={`grid size-5 place-items-center rounded-full border transition ${flags[check.id] === "pass" ? "border-[#b6ddd3] bg-[#b6ddd3] text-[#0f1714]" : "border-gold-400/20 hover:border-[#b6ddd3]/60"}`}><Check className="h-2.5 w-2.5" strokeWidth={3} /></button>
                  <button type="button" aria-pressed={flags[check.id] === "flag"} aria-label={`${check.label}: flag for review or regenerate`} onClick={() => onFlag(check.id, "flag")}
                    className={`grid size-5 place-items-center rounded-full border transition ${flags[check.id] === "flag" ? "border-amber-300 bg-amber-300 text-[#1a160e]" : "border-gold-400/20 hover:border-amber-300/60"}`}><Flag className="h-2.5 w-2.5" /></button>
                </span>
              </li>
            ))}
          </ul>
          {flagged ? <p className="mt-2 text-[10px] text-amber-100">Flagged assets should be retried before use. Retry keeps the same references.</p> : null}
        </details>
      ) : null}
    </div>
  )
}
