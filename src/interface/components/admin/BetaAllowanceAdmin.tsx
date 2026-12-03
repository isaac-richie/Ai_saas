"use client"

import { useActionState } from "react"
import { Loader2 } from "@/interface/components/ui/icons"
import {
  saveBetaSettings, setBetaUnlimited, setGenerationPaused, topUpBetaUnits, type AllowanceActionState,
} from "@/core/actions/inner-circle"
import { unitsGiven, unitsLeft, type BetaBalance, type BetaSettings } from "@/core/services/beta-allowance"

/** Kie credits one unit (up to 10 s of video) can cost, used only for the budget estimate shown here. */
export const CREDITS_PER_UNIT_ESTIMATE = 200
/** Kie sells credits at about half a cent each. */
export const USD_PER_CREDIT = 0.005

export type AllowanceData = {
  settings: BetaSettings
  balances: Record<string, BetaBalance>
} | null

function Feedback({ state }: { state: AllowanceActionState }) {
  if (!state) return null
  return (
    <span role={state.error ? "alert" : "status"} className={`text-[12px] ${state.error ? "text-red-200" : "text-[#b6ddd3]"}`}>
      {state.error ?? state.ok}
    </span>
  )
}

const field = "h-9 w-20 rounded-xl border border-white/[0.1] bg-black/30 px-2.5 text-[14px] tabular-nums text-white outline-none focus:border-gold-300/60"
const quietButton = "inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 px-3.5 text-[12.5px] text-white/80 transition hover:border-white/35 hover:text-white disabled:opacity-50"
const goldButton = "inline-flex h-9 items-center gap-1.5 rounded-full bg-[linear-gradient(100deg,#f3e5c0,#d9c08a_45%,#b08d52)] px-3.5 text-[12.5px] font-semibold text-[#14110b] transition hover:opacity-90 disabled:opacity-50"

/** Starting balance, daily cap, the pause switch, and what has been given out so far. */
export function BetaAllowancePanel({ data, givenUnits, testers }: { data: AllowanceData; givenUnits: number; testers: number }) {
  const [settingsState, saveSettings, saving] = useActionState(saveBetaSettings, null)
  const [pauseState, togglePause, pausing] = useActionState(setGenerationPaused, null)

  if (!data) {
    return (
      <section aria-labelledby="allowance-title" className="rounded-[28px] border border-amber-300/25 bg-amber-500/[0.06] p-4 sm:p-6">
        <h2 id="allowance-title" className="text-[18px] font-medium text-[#f1ece0]">Beta generations</h2>
        <p className="mt-1 text-[13.5px] text-amber-50/90">Beta balances aren&apos;t set up on this database yet. Apply migration 0061 in Supabase, then reload this page.</p>
      </section>
    )
  }

  const { settings } = data
  const credits = givenUnits * CREDITS_PER_UNIT_ESTIMATE
  return (
    <section aria-labelledby="allowance-title" className="rounded-[28px] border border-gold-400/[0.12] bg-[#111210] p-4 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-xl">
          <h2 id="allowance-title" className="text-[18px] font-medium text-[#f1ece0]">Beta generations</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-[#b0b8c4]">
            Each tester gets a balance of units. One unit is up to 10 seconds of video, so a 15-second clip uses 2. Failed generations are given back.
          </p>
        </div>
        <form action={togglePause} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="paused" value={settings.generationPaused ? "false" : "true"} />
          {settings.generationPaused ? (
            <span className="rounded-full bg-red-500/15 px-2.5 py-1 text-[12px] font-medium text-red-100">Generation is paused</span>
          ) : (
            <span className="rounded-full bg-[#b6ddd3]/10 px-2.5 py-1 text-[12px] text-[#b6ddd3]">Generation is on</span>
          )}
          <button
            type="submit"
            disabled={pausing}
            className={settings.generationPaused ? goldButton : "inline-flex h-9 items-center gap-1.5 rounded-full border border-red-400/40 px-3.5 text-[12.5px] text-red-100 transition hover:bg-red-500/10 disabled:opacity-50"}
          >
            {pausing && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            {settings.generationPaused ? "Turn generation back on" : "Pause all generation"}
          </button>
          <Feedback state={pauseState} />
        </form>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form action={saveSettings} className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
          <div className="flex flex-wrap items-end gap-4">
            <label className="text-[12.5px] text-[#b0b8c4]">
              Starting balance
              <span className="mt-1 flex items-center gap-2">
                <input name="startingUnits" inputMode="numeric" defaultValue={settings.startingUnits} className={field} aria-describedby="starting-hint" />
                <span className="text-[12.5px] text-white/60">units each</span>
              </span>
            </label>
            <label className="text-[12.5px] text-[#b0b8c4]">
              Daily cap
              <span className="mt-1 flex items-center gap-2">
                <input name="dailyGenerationCap" inputMode="numeric" defaultValue={settings.dailyGenerationCap ?? ""} placeholder="none" className={field} />
                <span className="text-[12.5px] text-white/60">a day (UTC)</span>
              </span>
            </label>
            <button type="submit" disabled={saving} className={goldButton}>
              {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />} Save
            </button>
          </div>
          <p id="starting-hint" className="mt-2 text-[12px] text-white/50">Changing the starting balance changes it for every tester. Top-ups stay on top.</p>
          <div className="mt-1 min-h-[18px]"><Feedback state={settingsState} /></div>
        </form>

        <div className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
          <p className="text-[12.5px] text-[#b0b8c4]">Given to {testers} {testers === 1 ? "tester" : "testers"} with access</p>
          <p className="mt-1 text-[28px] font-medium leading-none tabular-nums text-[#f6eedc]">{givenUnits.toLocaleString("en")} <span className="text-[14px] text-white/55">units</span></p>
          <p className="mt-2 text-[12.5px] text-white/60">
            At most about {credits.toLocaleString("en")} Kie credits (~${Math.round(credits * USD_PER_CREDIT).toLocaleString("en")}) if every unit is used, at {CREDITS_PER_UNIT_ESTIMATE} credits a unit. Unlimited accounts aren&apos;t included.
          </p>
        </div>
      </div>
    </section>
  )
}

/** One tester's balance, a top-up box and the unlimited switch, inside the members list. */
export function MemberAllowance({ email, balance, settings }: { email: string; balance: BetaBalance | undefined; settings: BetaSettings }) {
  const [topUpState, topUp, toppingUp] = useActionState(topUpBetaUnits, null)
  const [limitState, toggleLimit, toggling] = useActionState(setBetaUnlimited, null)
  const mine = balance ?? { bonusUnits: 0, unitsUsed: 0, unlimited: false, todayCount: 0 }
  const left = unitsLeft(settings, mine)
  const given = unitsGiven(settings, mine)

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-black/20 px-3 py-2">
      <span className="mr-1 text-[12.5px] text-[#d6d0c0]">
        {mine.unlimited ? (
          <span className="text-gold-100">Unlimited generations</span>
        ) : (
          <>
            <span className={`tabular-nums ${left === 0 ? "text-red-200" : "text-white"}`}>{left}</span> of <span className="tabular-nums">{given}</span> units left
            {settings.dailyGenerationCap != null && <span className="text-white/50"> · {mine.todayCount} of {settings.dailyGenerationCap} today</span>}
          </>
        )}
      </span>
      {!mine.unlimited && (
        <form action={topUp} className="flex items-center gap-1.5">
          <input type="hidden" name="email" value={email} />
          <label className="sr-only" htmlFor={`units-${email}`}>Units to add for {email}</label>
          <input id={`units-${email}`} name="units" inputMode="numeric" defaultValue={5} className={`${field} h-8 w-16`} />
          <button type="submit" disabled={toppingUp} className={`${quietButton} h-8`}>
            {toppingUp && <Loader2 className="size-3 animate-spin" aria-hidden="true" />} Add units
          </button>
        </form>
      )}
      <form action={toggleLimit}>
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="unlimited" value={mine.unlimited ? "false" : "true"} />
        <button type="submit" disabled={toggling} className={`${quietButton} h-8`}>
          {toggling && <Loader2 className="size-3 animate-spin" aria-hidden="true" />} {mine.unlimited ? "Turn limits back on" : "Make unlimited"}
        </button>
      </form>
      <Feedback state={topUpState ?? limitState} />
    </div>
  )
}
