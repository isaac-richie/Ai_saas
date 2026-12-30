"use client"

import { useEffect, useRef } from "react"
import { pollPendingGalleryAssets } from "@/core/actions/gallery"

/** Waits between tries: soon after opening, then rarely. The nightly sweep carries on after that. */
const WAITS = [3_000, 30_000, 120_000, 300_000]

/** Copies finished files still on a temporary link to our storage while the page is open. */
export function useKeepUnsaved(ids: string[], onChanged: () => void) {
    const key = ids.join(",")
    const changed = useRef(onChanged)
    useEffect(() => { changed.current = onChanged })

    useEffect(() => {
        if (!key) return
        let stopped = false
        let timer: ReturnType<typeof setTimeout>
        const next = (attempt: number) => {
            if (stopped || attempt >= WAITS.length) return
            timer = setTimeout(async () => {
                const result = await pollPendingGalleryAssets(key.split(",")).catch(() => null)
                if (stopped) return
                if (result?.changed) changed.current()
                else next(attempt + 1)
            }, WAITS[attempt])
        }
        next(0)
        return () => { stopped = true; clearTimeout(timer) }
    }, [key])
}
