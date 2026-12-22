"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { toast } from "sonner"
import { CHECK_EVERY_MS, liveBuild, VersionWatch } from "@/interface/lib/new-version"

const TOAST_ID = "new-version"

/** An open tab keeps the version it loaded, so the studio says when a newer one is live. It never refreshes by itself. */
export function NewVersionNotice() {
  const inStudio = usePathname().startsWith("/dashboard")
  const [watch] = useState(() => new VersionWatch(process.env.NEXT_PUBLIC_BUILD_ID ?? "", liveBuild))

  useEffect(() => {
    if (!inStudio) return
    let left = false
    const check = async () => {
      if (document.visibilityState !== "visible" || !(await watch.check()) || left) return
      toast("A new version is ready", {
        id: TOAST_ID,
        description: "Save your work, then refresh.",
        duration: Infinity,
        classNames: { actionButton: "!h-10 !px-4" },
        onDismiss: () => watch.dismissed(),
        action: {
          label: "Refresh",
          // Stay on screen: the editor may ask about unsaved changes, and the answer can be "stay".
          onClick: (event) => { event.preventDefault(); window.location.reload() },
        },
      })
    }
    void check()
    const timer = setInterval(check, CHECK_EVERY_MS)
    window.addEventListener("focus", check)
    window.addEventListener("online", check)
    document.addEventListener("visibilitychange", check)
    return () => {
      left = true
      clearInterval(timer)
      window.removeEventListener("focus", check)
      window.removeEventListener("online", check)
      document.removeEventListener("visibilitychange", check)
    }
  }, [inStudio, watch])

  return null
}
