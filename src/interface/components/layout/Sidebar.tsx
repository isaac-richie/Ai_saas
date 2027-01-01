"use client"

import { Fragment } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/core/utils"
import { Button } from "@/interface/components/ui/button"
import { LogOut, Lock } from "@/interface/components/ui/icons"
import { motion } from "framer-motion"
import { AnimatedBrandMark } from "@/interface/components/branding/AnimatedBrandMark"
import { logout } from "@/core/actions/auth"
import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { NAV_ITEMS, PRIMARY_NAV } from "./nav-items"

const links = SIMPLE_STUDIO ? PRIMARY_NAV : NAV_ITEMS

/** A quiet label above the first item of each group. */
const GROUPS: Record<string, string> = { "/dashboard/reels": "Studios", "/dashboard/edit": "Finish" }

interface SidebarProps {
    isOpen: boolean
}


export function Sidebar({ isOpen }: SidebarProps) {
    const pathname = usePathname()

    return (
        <aside
            data-open={isOpen}
            className={cn(
                "workspace-sidebar fixed left-0 top-0 z-40 h-screen border-r text-white transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                isOpen ? "translate-x-0 w-72" : "-translate-x-full w-72 md:translate-x-0 md:w-20"
            )}
        >
            <div className="flex h-16 items-center px-4">
                <Link href="/dashboard" className="group flex items-center gap-3">
                    <AnimatedBrandMark className="h-9 w-9 transition-transform duration-500 group-hover:scale-105" />
                    <span className={cn("leading-none transition-all", !isOpen && "md:hidden")}>
                        <span className="wide block text-[17px] font-medium text-ink-1">Visiowave</span>
                    </span>
                </Link>
            </div>

            <div className="flex h-[calc(100%-4rem)] flex-col justify-between py-4">
                <nav aria-label="Main" className={SIMPLE_STUDIO ? "space-y-2 px-2" : "px-2"}>
                    {links.map((item, index) => {
                        const isActive = item.isActive(pathname)
                        const isDisabled = Boolean(item.disabled)

                        const itemClassName = cn(
                            "group relative isolate flex items-center gap-3 px-3 py-2",
                            isDisabled && "cursor-not-allowed !border-dashed !border-white/10 bg-white/[0.02] opacity-55",
                            !isOpen && "md:justify-center md:px-2"
                        )

                        const label = !SIMPLE_STUDIO && isOpen && GROUPS[item.href] ? <span className="workspace-nav-label">{GROUPS[item.href]}</span> : null

                        if (isDisabled) {
                            return (
                                <Fragment key={item.href}>
                                {label}
                                <div
                                    data-tour={item.tour}
                                    aria-disabled="true"
                                    className={itemClassName}
                                >
                                    <item.icon className={cn("size-5 shrink-0", isOpen && "hidden")} weight="regular" />
                                    <span className={cn("transition-all", !isOpen && "md:hidden")}>{item.name}{item.badge ? <span className="ml-2 text-[12px] font-normal text-faint">{item.badge}</span> : null}</span>
                                    {isOpen ? (
                                        <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-gold-400/20 bg-gold-400/5 px-2 py-0.5 text-[11px] uppercase tracking-[0.18em] text-gold-300/70">
                                            <Lock className="size-3" />
                                            Beta
                                        </span>
                                    ) : null}
                                </div>
                                </Fragment>
                            )
                        }

                        return (
                            <motion.div
                                key={item.href}
                                initial={{ opacity: 0, x: -8 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ duration: 0.5, delay: 0.04 * index, ease: [0.22, 1, 0.36, 1] }}
                            >
                                {label}
                                <Link
                                    href={item.href}
                                    aria-current={isActive ? "page" : undefined}
                                    title={item.name}
                                    data-tour={item.tour}
                                    className={itemClassName}
                                >
                                    {isActive ? (
                                        <motion.span
                                            layoutId="workspace-nav-pill"
                                            className="workspace-nav-pill"
                                            transition={{ type: "spring", stiffness: 420, damping: 36 }}
                                        />
                                    ) : null}
                                    <item.icon className={cn("size-5 shrink-0", !SIMPLE_STUDIO && isOpen && "hidden")} weight={isActive ? "fill" : "regular"} />
                                    <span className={cn("transition-all", !isOpen && "md:hidden")}>{item.name}{item.badge ? <span className="ml-2 text-[12px] font-normal text-faint">{item.badge}</span> : null}</span>
                                </Link>
                            </motion.div>
                        )
                    })}
                </nav>

                <div className="px-2">
                    <Button
                        variant="ghost"
                        className={cn(
                            "w-full justify-start gap-3 text-[15px] font-normal text-quiet",
                            !isOpen && "md:justify-center md:px-2"
                        )}
                        onClick={async () => {
                            await logout()
                        }}
                    >
                        <LogOut className="size-4 shrink-0" />
                        <span className={cn("transition-all", !isOpen && "md:hidden")}>Log out</span>
                    </Button>
                </div>
            </div>
        </aside>
    )
}
