"use client"

import { useSyncExternalStore } from "react"
import { cn } from "@/core/utils"
import { LOOKS, LOOK_KEY, isLook, type Look } from "@/interface/lib/look"

const CHANGED = "visiowave:look"

function subscribe(run: () => void) {
    // Another tab switched: follow it.
    const follow = (event: StorageEvent) => {
        if (event.key !== LOOK_KEY) return
        document.documentElement.dataset.look = isLook(event.newValue) ? event.newValue : "gold"
        run()
    }
    window.addEventListener(CHANGED, run)
    window.addEventListener("storage", follow)
    return () => {
        window.removeEventListener(CHANGED, run)
        window.removeEventListener("storage", follow)
    }
}

function current(): Look {
    const look = document.documentElement.dataset.look
    return isLook(look) ? look : "gold"
}

function choose(look: Look) {
    document.documentElement.dataset.look = look
    try {
        window.localStorage.setItem(LOOK_KEY, look)
    } catch {
        // Private browsing: the choice lasts until the page is reloaded.
    }
    window.dispatchEvent(new Event(CHANGED))
}

/** While we decide on one colour: tap a dot and the whole site changes. */
export function LookSwitch() {
    const look = useSyncExternalStore<Look>(subscribe, current, () => "gold")
    return (
        <div role="group" aria-label="Colour" className="flex items-center">
            {LOOKS.map((item) => (
                <button key={item.id} type="button" aria-label={item.name} title={item.name} aria-pressed={look === item.id} onClick={() => choose(item.id)} className="grid h-11 w-8 place-items-center md:h-9">
                    <span className={cn("size-3.5 rounded-full outline-2 outline-offset-2 transition-[outline-color,opacity] duration-200", look === item.id ? "outline-ink-1" : "opacity-60 outline-transparent")} style={{ background: item.dot }} />
                </button>
            ))}
        </div>
    )
}
