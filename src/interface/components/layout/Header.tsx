"use client"

import { useEffect, useMemo } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Button } from "@/interface/components/ui/button"
import { ArrowLeft, Menu, HelpCircle } from "@/interface/components/ui/icons"
import { AnimatePresence, motion } from "framer-motion"
import Link from "next/link"
import { AnimatedBrandMark } from "@/interface/components/branding/AnimatedBrandMark"
import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { StudioPicker } from "./StudioPicker"
import { LookSwitch } from "./LookSwitch"
import { CommandPalette } from "./CommandPalette"
import { wayBack, seePage, useBackStep } from "./step-back"

interface HeaderProps {
    toggleSidebar: () => void
}

export function Header({ toggleSidebar }: HeaderProps) {
    const pathname = usePathname()
    const router = useRouter()
    const step = useBackStep()
    useEffect(() => seePage(pathname), [pathname])
    const home = pathname === "/dashboard"

    function goBack() {
        if (step) {
            step.go()
            // The earlier step begins at its top, wherever the creator had scrolled to.
            window.scrollTo({ top: 0 })
            return
        }
        const way = wayBack()
        if (way === "history") router.back()
        else router.push(way)
    }

    const title = useMemo(() => {
        if (pathname.includes("/settings")) return "Settings"
        if (pathname.startsWith("/dashboard/edit")) return "Edit"
        if (pathname.includes("/fast-video")) return "Create"
        if (pathname.includes("/mimic")) return "Mimic"
        if (pathname.startsWith("/dev/anime")) return "Anime Studio"
        if (pathname.startsWith("/dev/visio")) return "Visio"
        if (pathname.includes("/anime")) return "Anime Studio"
        if (pathname.includes("/music")) return "Music Video"
        if (pathname.includes("/voice")) return "Voice Studio"
        if (pathname.includes("/reels")) return "Reels"
        if (pathname.includes("/scenes/")) return "Scene"
        if (pathname.includes("/studio")) return "Scene Studio"
        if (pathname.includes("/gallery")) return SIMPLE_STUDIO ? "Library" : "My videos"
        if (pathname.includes("/exports")) return "Downloads"
        if (pathname.includes("/projects")) return "Project"
        return "Home"
    }, [pathname])

    return (
        <header className="workspace-topbar sticky top-0 z-30 flex h-16 w-full items-center border-b px-3 sm:px-4 md:px-8">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <Button aria-label="Toggle sidebar" variant="ghost" size="icon" onClick={toggleSidebar} className="hidden rounded-xl border border-transparent text-ink-2 hover:border-gold-400/20 md:inline-flex">
                    <Menu className="size-4" />
                </Button>
                {home && !step ? (
                    <Link href="/dashboard" aria-label="Visiowave home" className="md:hidden">
                        <AnimatedBrandMark className="h-8 w-8" />
                    </Link>
                ) : (
                    <button type="button" data-back={step ? "step" : "page"} onClick={goBack} disabled={step?.off} aria-label={step ? `Back to ${step.to}` : "Back to the page before"} title={step ? `Back to ${step.to}` : "Back"}
                        className="-ml-1 inline-flex h-11 min-w-0 shrink-0 items-center gap-2 rounded-xl px-2 text-[13px] text-ink-2 transition-colors duration-200 enabled:hover:text-gold-100 disabled:opacity-50 md:ml-0">
                        <ArrowLeft className="size-4 shrink-0" aria-hidden />
                        <span>Back{step && <span className="hidden md:inline"> to {step.to}</span>}</span>
                    </button>
                )}
                <div className="relative min-w-0 overflow-hidden">
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.p
                            key={title}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -8 }}
                            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                            className="workspace-topbar-title truncate whitespace-nowrap text-ink-1"
                        >
                            {title}
                        </motion.p>
                    </AnimatePresence>
                </div>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
                {SIMPLE_STUDIO ? <><StudioPicker /><div className="hidden md:block"><LookSwitch /></div></> : <LookSwitch />}
                <CommandPalette />
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="workspace-topbar-pill px-2 sm:px-3"
                    onClick={() => window.dispatchEvent(new CustomEvent("aisas:start-tour"))}
                    title="Start tour"
                    aria-label="Start product tour"
                >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span className="hidden lg:inline">Tour</span>
                </Button>
            </div>
        </header>
    )
}
