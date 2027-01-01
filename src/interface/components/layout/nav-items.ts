// Phosphor duotone: an outline plus a soft filled accent, like the editor's own glyphs. Active items turn solid.
import { CREATE_PATHS, studioSection } from "@/core/config/studio-navigation"
import type { ComponentType } from "react"
import { Megaphone, PencilLine, Waveform, DeviceMobileCamera, FilmReel, FilmScript, FilmSlate, GearSix, House, MaskHappy, MusicNotes, Scissors, type IconWeight } from "@phosphor-icons/react"
import { CreateGlyph } from "@/interface/components/ui/icons"
import { musicVideoOn } from "@/core/config/music"
import { MIMIC_ENABLED, STUDIO_ENABLED } from "@/core/config/feature-flags"

export type NavItem = {
    name: string
    href: string
    /** A Phosphor icon, or one of ours drawn in the same weights. */
    icon: ComponentType<{ className?: string; weight?: IconWeight }>
    tour: string
    /** A short tag after the name, such as "Beta". */
    badge?: string
    disabled?: boolean
    /** The one primary action; the phone tab bar raises it in the middle. */
    primary?: boolean
    /** Left out of the phone tab bar (it has four slots); still in the desktop sidebar. */
    desktopOnly?: boolean
    isActive: (pathname: string) => boolean
}

/** One menu for every screen size: plain names that say what each page does. */
export const NAV_ITEMS: NavItem[] = [
    // On phones the logo goes home, so the tab bar's slot goes to Reels.
    { name: "Home", href: "/dashboard", icon: House, tour: "nav-home", desktopOnly: true, isActive: (pathname) => pathname === "/dashboard" },
    { name: "Create", href: "/dashboard/fast-video", icon: CreateGlyph, tour: "nav-create", primary: true, isActive: (pathname) => pathname.startsWith("/dashboard/fast-video") },
    { name: "Reels", href: "/dashboard/reels", icon: DeviceMobileCamera, tour: "nav-reels", isActive: (pathname) => pathname.startsWith("/dashboard/reels") },
    ...(process.env.NEXT_PUBLIC_ANIME_STUDIO === "true" ? [{ name: "Anime Studio", href: "/dashboard/anime", icon: PencilLine, tour: "nav-anime", badge: "Beta", desktopOnly: true, isActive: (pathname: string) => pathname.startsWith("/dashboard/anime") }] : []),
    ...(musicVideoOn({ NEXT_PUBLIC_MUSIC_VIDEO: process.env.NEXT_PUBLIC_MUSIC_VIDEO ?? "false" }) ? [{ name: "Music Video", href: "/dashboard/music", icon: MusicNotes, tour: "nav-music", badge: "Beta", desktopOnly: true, isActive: (pathname: string) => pathname.startsWith("/dashboard/music") }] : []),
    { name: "Voice Studio", href: "/dashboard/voice", icon: Waveform, tour: "nav-voice", desktopOnly: true, isActive: (pathname) => pathname.startsWith("/dashboard/voice") },
    // The phone tab bar has four slots beside Create, so Mimic is reached there from the Edit page.
    { name: "Mimic", badge: "Beta", href: "/dashboard/mimic", icon: MaskHappy, tour: "nav-mimic", disabled: !MIMIC_ENABLED, desktopOnly: true, isActive: (pathname) => pathname.startsWith("/dashboard/mimic") },
    { name: "Edit", href: "/dashboard/edit", icon: Scissors, tour: "nav-edit", isActive: (pathname) => pathname.startsWith("/dashboard/edit") },
    { name: "Scene Studio", href: "/dashboard/studio", icon: FilmSlate, tour: "nav-studio", disabled: !STUDIO_ENABLED, desktopOnly: true, isActive: (pathname) => pathname.startsWith("/dashboard/studio") || pathname.startsWith("/dashboard/projects") || pathname.startsWith("/dashboard/sequences") },
    { name: "My videos", href: "/dashboard/gallery", icon: FilmReel, tour: "nav-videos", isActive: (pathname) => pathname.startsWith("/dashboard/gallery") || pathname.startsWith("/dashboard/exports") },
    { name: "Settings", href: "/dashboard/settings", icon: GearSix, tour: "nav-settings", isActive: (pathname) => pathname.startsWith("/dashboard/settings") || pathname.startsWith("/settings") },
]

export const PRIMARY_NAV: NavItem[] = NAV_ITEMS
    .filter(item => ['nav-home', 'nav-create', 'nav-edit', 'nav-videos', 'nav-settings'].includes(item.tour))
    .map(item => {
        const name = item.tour === 'nav-videos' ? 'Library' : item.name
        return { ...item, name, desktopOnly: false, isActive: path => studioSection(path) === name }
    })

export const STUDIO_LINKS = [
    { name: 'Quick video', href: CREATE_PATHS.quick, icon: CreateGlyph, hint: 'Make one clip' },
    { name: 'Longer film', href: CREATE_PATHS.film, icon: FilmScript, hint: 'Plan a connected story' },
    { name: 'Ads & UGC', href: CREATE_PATHS.ads, icon: Megaphone, hint: 'Showcase a product' },
    ...NAV_ITEMS.filter(item => !item.disabled && !PRIMARY_NAV.some(primary => primary.tour === item.tour))
        .map(item => ({ name: item.name, href: item.href, icon: item.icon, hint: ({
            'nav-reels': 'Create a vertical short', 'nav-anime': 'Animate a story', 'nav-music': 'Bring a song to life',
            'nav-voice': 'Read a script', 'nav-mimic': 'Transform a performance', 'nav-studio': 'Build shot by shot',
        } as Record<string, string>)[item.tour] })),
]
