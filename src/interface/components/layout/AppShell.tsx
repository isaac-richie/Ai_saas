"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { Sidebar } from "./Sidebar"
import { Header } from "./Header"
import { MobileTabBar } from "./MobileTabBar"
import { cn } from "@/core/utils"
import { GuidedTour } from "@/interface/components/onboarding/GuidedTour"

const REDUCE_MOTION_STORAGE_KEY = "aisas.motion.reduce"

// The authenticated layout owns the dashboard shell. Its VisioDock must stay
// outside both the keyed page transition and the full-screen editor switch.
export function AppShell({ children }: { children: React.ReactNode }) {
    const path = usePathname()
    if (path === "/dashboard" || path.startsWith("/dashboard/")) return <>{children}</>
    return <StudioShell>{children}</StudioShell>
}

export function StudioShell({ children }: { children: React.ReactNode }) {
    // Open from the very first paint, so the page never slides sideways after loading. Phones hide it with CSS.
    const [isSidebarOpen, setIsSidebarOpen] = useState(true)
    const pathname = usePathname()
    const [firstPath] = useState(pathname)

    useEffect(() => {
        try {
            const saved = window.localStorage.getItem(REDUCE_MOTION_STORAGE_KEY) === "1"
            document.documentElement.classList.toggle("motion-reduce-user", saved)
        } catch {
            // no-op
        }
    }, [])

    const isAuthRoute =
        pathname.startsWith("/login") ||
        pathname.startsWith("/signup") ||
        pathname.startsWith("/verify") ||
        pathname.startsWith("/forgot-password") ||
        pathname.startsWith("/reset-password") ||
        pathname.startsWith("/auth/")

    const isPublicRoute = pathname === "/" || pathname === "/inner-circle" || pathname.startsWith("/inner-circle/") || pathname === "/privacy" || pathname === "/terms"

    // The editor and review links are full-screen pages with their own navigation.
    if (pathname.startsWith("/dashboard/editor") || pathname.startsWith("/dev/editor") || pathname.startsWith("/dev/lighting") || pathname.startsWith("/dev/create") || pathname.startsWith("/dev/locks") || pathname.startsWith("/dev/review") || pathname.startsWith("/v/")) {
        return (
            <div className="h-dvh overflow-hidden bg-obsidian-950 text-white">
                <main id="main-content" className="h-full">
                    {children}
                </main>
            </div>
        )
    }

    if (isAuthRoute || isPublicRoute) {
        return (
            <div className="relative min-h-screen bg-obsidian-950 text-white">
                <main className="w-full min-h-screen mx-auto">
                    <div key={pathname} className={pathname === firstPath ? undefined : "page-in"}>{children}</div>
                </main>
            </div>
        )
    }

    return (
        <div className="studio-workspace relative min-h-screen text-white">
            <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-black focus:px-3 focus:py-2 focus:text-white">
                Skip to main content
            </a>
            {/* Phones navigate with the bottom tab bar; the sidebar is desktop-only. */}
            <div className="hidden md:block">
                <Sidebar isOpen={isSidebarOpen} />
            </div>

            <div
                className={cn(
                    "relative z-20 flex min-h-screen flex-1 flex-col transition-[margin] duration-300 ease-out",
                    isSidebarOpen ? "ml-0 md:ml-72" : "ml-0 md:ml-20"
                )}
            >
                <Header
                    toggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
                />
                <main id="main-content" className="flex-1 overflow-x-clip px-4 pb-32 pt-5 md:px-8 md:pb-10 md:pt-6 lg:px-10">
                    <div key={pathname} className={pathname === firstPath ? undefined : "page-in"}>{children}</div>
                </main>
                <footer className="workspace-footer hidden px-4 py-4 text-[13px] md:block md:px-8 lg:px-10">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>Visiowave Studios</span>
                        <div className="flex items-center gap-3">
                            <a href="#main-content">Back to top</a>
                            <a href="/dashboard/settings">Help Center</a>
                            <a href="/dashboard/exports">Downloads</a>
                        </div>
                    </div>
                </footer>
            </div>
            <MobileTabBar />
            <GuidedTour />
        </div>
    )
}
