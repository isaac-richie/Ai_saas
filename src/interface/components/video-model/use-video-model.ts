"use client"

import { useCallback, useSyncExternalStore } from "react"
import { isVideoModelChoice, type VideoModelChoice } from "@/core/config/kie-video-models"

const CHANGED = "visiowave:video-model"
const listen = (update: () => void) => {
  window.addEventListener(CHANGED, update)
  window.addEventListener("storage", update)
  return () => { window.removeEventListener(CHANGED, update); window.removeEventListener("storage", update) }
}
/** For a browser that refuses storage: the choice still holds until the page closes. */
const session = new Map<string, string>()

/** The model last picked in one section of the studio, remembered on this device. Auto until one is. */
export function useVideoModel(section: "reels" | "scene" | "music" | "anime"): [VideoModelChoice, (choice: VideoModelChoice) => void] {
  const key = `visiowave-video-model-${section}`
  const saved = useSyncExternalStore(listen, () => {
    try { return session.get(key) ?? window.localStorage.getItem(key) } catch { return session.get(key) ?? null }
  }, () => null)
  const choose = useCallback((choice: VideoModelChoice) => {
    session.set(key, choice)
    try { window.localStorage.setItem(key, choice) } catch { /* Kept for this visit only. */ }
    window.dispatchEvent(new Event(CHANGED))
  }, [key])
  return [isVideoModelChoice(saved) ? saved : "auto", choose]
}
