"use client"

import { forwardRef, useImperativeHandle, useRef, useState } from "react"
import { Package, UserRound } from "@/interface/components/ui/icons"
import { Textarea } from "@/interface/components/ui/textarea"
import { missingReferenceMentions, referenceMentions, labelledCampaignReferences, type CampaignReferences } from "@/core/validation/campaign-references"

export type CampaignBriefInputHandle = { insertTag: (tag: string) => void }

/** The word being typed at the caret, if it starts with @ or #. */
export function tagQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)([@#])([\p{L}\p{N}]*)$/u.exec(text.slice(0, caret))
  return match ? { start: caret - match[2].length - match[3].length, query: match[3].toLowerCase() } : null
}

/** Puts a tag at the caret (or replaces the @word being typed), with a space either side as needed. */
export function insertTagAt(text: string, selectionStart: number, selectionEnd: number, tag: string, replaceFrom?: number) {
  const from = replaceFrom ?? selectionStart
  const before = text.slice(0, from)
  const after = text.slice(selectionEnd)
  const lead = before && !/\s$/.test(before) ? " " : ""
  const trail = after.startsWith(" ") ? "" : " "
  const next = `${before}${lead}${tag}${trail}${after}`
  return { text: next, caret: before.length + lead.length + tag.length + trail.length }
}

/**
 * The ad-set brief. Typing @ or # lists the references that are attached (Character 1, Product 2…);
 * picking one inserts its tag. Tags and plain words ("product 2") both map to the same reference.
 */
export const CampaignBriefInput = forwardRef<CampaignBriefInputHandle, {
  value: string
  onChange: (value: string) => void
  references: CampaignReferences
  placeholder?: string
  className?: string
}>(function CampaignBriefInput({ value, onChange, references, placeholder, className }, handle) {
  const area = useRef<HTMLTextAreaElement>(null)
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null)
  const [active, setActive] = useState(0)
  const options = labelledCampaignReferences(references).map(({ label, tag, ref }) => ({ label, tag, name: ref.name, type: ref.type }))
  const matches = query
    ? options.filter((option) => option.tag.slice(1).toLowerCase().startsWith(query.query) || option.name.toLowerCase().startsWith(query.query))
    : []
  const open = matches.length > 0
  const mentioned = referenceMentions(value)
  const missing = missingReferenceMentions(value, references)

  const apply = (tag: string, replaceFrom?: number) => {
    const el = area.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const next = insertTagAt(value, start, end, tag, replaceFrom)
    onChange(next.text)
    setQuery(null)
    requestAnimationFrame(() => {
      // Skip if the text changed again in the meantime, so the caret never jumps back.
      if (!area.current || area.current.value !== next.text) return
      area.current.focus()
      area.current.setSelectionRange(next.caret, next.caret)
    })
  }
  useImperativeHandle(handle, () => ({ insertTag: (tag: string) => apply(tag) }))

  const track = (el: HTMLTextAreaElement) => {
    setQuery(tagQueryAt(el.value, el.selectionStart))
    setActive(0)
  }

  return (
    <div className="relative">
      <Textarea id="ugc-brief"
        ref={area}
        value={value}
        onChange={(event) => { onChange(event.target.value); track(event.target) }}
        onKeyUp={(event) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) track(event.currentTarget) }}
        onClick={(event) => track(event.currentTarget)}
        onBlur={() => setQuery(null)}
        onKeyDown={(event) => {
          if (!open) return
          if (event.key === "ArrowDown") { event.preventDefault(); setActive((i) => (i + 1) % matches.length) }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => (i - 1 + matches.length) % matches.length) }
          else if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); apply(matches[active].tag, query!.start) }
          else if (event.key === "Escape") { event.preventDefault(); setQuery(null) }
        }}
        placeholder={placeholder}
        className={className}
        role="combobox"
        aria-expanded={open}
        aria-controls="campaign-tag-list"
        aria-autocomplete="list"
        aria-activedescendant={open ? `campaign-tag-${active}` : undefined}
        aria-label="Your product or brief"
      />
      {open ? (
        <ul id="campaign-tag-list" role="listbox" aria-label="References you can tag" className="absolute left-2 top-full z-20 mt-1 min-w-[220px] overflow-hidden rounded-xl border border-gold-400/25 bg-[#121310] p-1 shadow-xl">
          {matches.map((option, index) => (
            <li key={option.tag} id={`campaign-tag-${index}`} role="option" aria-selected={index === active}
              // mousedown keeps the textarea's caret, which blur would otherwise lose.
              onMouseDown={(event) => { event.preventDefault(); apply(option.tag, query!.start) }}
              onMouseEnter={() => setActive(index)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] ${index === active ? "bg-gold-400/15 text-gold-50" : "text-[#c8c3b3]"}`}>
              {option.type === "character" ? <UserRound className="h-3 w-3 text-gold-300" /> : <Package className="h-3 w-3 text-gold-300" />}
              <span className="font-medium">{option.tag}</span>
              <span className="truncate text-[11px] text-[#8f9086]">{option.name === option.label ? "" : option.name}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {missing.length ? (
        <p role="alert" className="mt-1.5 text-[11px] text-amber-100">
          {missing.join(" and ")} {missing.length === 1 ? "has" : "have"} no image yet. Add {missing.length === 1 ? "it" : "them"} below or remove the tag.
        </p>
      ) : mentioned.length ? (
        <p className="mt-1.5 text-[11px] text-[#8f9086]">Linked: {mentioned.map((label) => {
          const ref = options.find((option) => option.label === label)
          return ref && ref.name !== label ? `${label} (${ref.name})` : label
        }).join(", ")}</p>
      ) : options.length ? (
        <p className="mt-1.5 text-[11px] text-[#8f9086]">Type @ to tag a reference, or click its picture below.</p>
      ) : null}
    </div>
  )
})
