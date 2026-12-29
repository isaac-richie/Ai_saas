"use client"

import { useId } from "react"
import { ChevronDown } from "@/interface/components/ui/icons"
import { chooseVideoModel, enabledVideoModels, modelForChoice, modelNote, type ShotNeeds, type VideoModelChoice } from "@/core/config/kie-video-models"

/** The same model picker for every section: Auto first, then every model, each with what it is best for. */
export function VideoModelPicker({ value, onChange, needs, id, disabled = false, autoNote, autoTitle = "Auto" }: {
  value: VideoModelChoice
  onChange: (choice: VideoModelChoice) => void
  needs: ShotNeeds
  /** Lets another button open the list ("Try another model"). */
  id?: string
  disabled?: boolean
  /** Said on the Auto row instead of the model it picked, where one choice covers many different shots. */
  autoNote?: string
  /** Where leaving it alone means something else, such as keeping the model a shot was made with. */
  autoTitle?: string
}) {
  const name = useId()
  const models = enabledVideoModels()
  const auto = chooseVideoModel(needs, models)
  const active = modelForChoice(value, needs, models)
  // A saved choice that is off is shown as what will really run.
  const picked: VideoModelChoice = active.id === value ? value : "auto"
  const rows = [
    { id: "auto" as const, title: autoTitle, note: autoNote ?? `${auto.family.label}: ${auto.why}`, fact: "Recommended" },
    ...models.map((family) => ({
      id: family.id, title: family.label, note: modelNote(family, needs) ?? family.bestFor,
      fact: `${family.minSeconds} to ${family.maxSeconds} s${family.resolution ? ` · ${family.resolution}` : ""}`,
    })),
  ]
  return (
    <details id={id} data-video-model={picked}
      // Opened low on the screen, the last models sat under the phone's menu and Create's own bar, and a tap there left the page.
      onToggle={(event) => { if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" }) }}
      className="group/model scroll-mt-24 scroll-mb-72 border-y border-white/[0.08]">
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <span className="text-[13px] font-medium text-[#ece6d6]">AI model</span>
        <span className="min-w-0 flex-1 truncate text-right text-[13px] text-gold-100">{picked === "auto" ? (autoNote ? autoTitle : `Auto · ${auto.family.label}`) : active.label}</span>
        <ChevronDown className="size-4 shrink-0 text-[#9aa1ab] transition-transform duration-300 group-open/model:rotate-180 motion-reduce:transition-none" />
      </summary>
      <fieldset disabled={disabled} className="pb-2">
        <legend className="sr-only">AI model</legend>
        {rows.map((row) => (
          <label key={row.id} className={`flex min-h-[56px] items-center gap-3 border-t border-white/[0.06] py-2 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
            <input type="radio" name={name} value={row.id} checked={picked === row.id} onChange={() => onChange(row.id)}
              className="size-4 shrink-0 accent-[#d9c08a]" />
            <span className="min-w-0 flex-1">
              <span className={`block text-[14px] ${picked === row.id ? "text-gold-50" : "text-[#ece6d6]"}`}>{row.title}</span>
              <span className="block text-[12.5px] leading-snug text-[#9aa1ab]">{row.note}</span>
            </span>
            <span className="shrink-0 text-right text-[12px] tabular-nums text-[#9aa1ab]">{row.fact}</span>
          </label>
        ))}
      </fieldset>
    </details>
  )
}
