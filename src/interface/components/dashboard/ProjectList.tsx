"use client"

import { Project } from "@/core/actions/projects"
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/interface/components/ui/card"
import { Badge } from "@/interface/components/ui/badge"
import { Input } from "@/interface/components/ui/input"
import Link from "next/link"
import Image from "next/image"
import { Clock4, Folder, Layers, Search } from "@/interface/components/ui/icons"
import { useMemo, useState } from "react"
import { ArrowUpRight } from "@/interface/components/ui/icons"
import { DeleteProjectButton } from "./DeleteProjectButton"
import type * as React from "react"

interface ProjectListProps {
    projects: Project[]
    /** Home shows only the most recent few, without search, plus a link to the rest. */
    limit?: number
}

export function ProjectList({ projects, limit }: ProjectListProps) {
    const [query, setQuery] = useState("")
    const [sortBy, setSortBy] = useState<"updated_desc" | "created_desc" | "name_asc" | "name_desc" | "shots_desc">("updated_desc")

    // Saved covers can expire; the project then gets its own poster instead of a broken picture.
    const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
    const coverFailed = (id: string) => setFailed((now) => new Set(now).add(id))

    const filteredProjects = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase()
        const base = normalizedQuery
            ? projects.filter((project) =>
                [project.name, project.description || "", project.status || ""]
                    .join(" ")
                    .toLowerCase()
                    .includes(normalizedQuery)
            )
            : [...projects]

        const sorted = [...base]
        sorted.sort((a, b) => {
            if (sortBy === "name_asc") return a.name.localeCompare(b.name)
            if (sortBy === "name_desc") return b.name.localeCompare(a.name)
            if (sortBy === "created_desc") return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
            if (sortBy === "shots_desc") return (b.shot_count ?? 0) - (a.shot_count ?? 0)

            const aDate = new Date(a.updated_at || a.created_at).getTime()
            const bDate = new Date(b.updated_at || b.created_at).getTime()
            return bDate - aDate
        })

        return limit ? sorted.slice(0, limit) : sorted
    }, [projects, query, sortBy, limit])

    if (projects.length === 0) {
        return (
            <div className="lux-rise flex h-64 flex-col items-center justify-center rounded-3xl border border-dashed border-gold-400/20 [background:radial-gradient(70%_120%_at_50%_0%,rgba(217,192,138,0.07),transparent_60%),#0f110f] text-center text-white">
                <div className="grid size-14 place-items-center rounded-2xl border border-gold-400/20 bg-gold-400/[0.06] text-gold-300 shadow-[0_0_40px_-12px_rgba(217,192,138,0.6)]">
                    <Folder className="h-6 w-6" strokeWidth={1.5} />
                </div>
                <h3 className="mt-5 text-xl font-light tracking-tight">Your first <span className="lux-serif text-gold-300">production</span> awaits</h3>
                <p className="mb-2 mt-2 max-w-sm text-sm text-[#a3a59a]">Create your first project to start structuring scenes and generating visuals.</p>
            </div>
        )
    }

    return (
        <div className="space-y-4">
            {limit ? null : <div className="lux-glass flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3">
                <div className="relative min-w-0 basis-56 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-gold-400/70" />
                    <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search projects..."
                        aria-label="Search projects"
                        className="h-9 rounded-xl border-line bg-white/5 pl-9 text-white placeholder:text-white/35"
                    />
                </div>
                <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-[0.2em] text-[#8f9086]">Sort</span>
                    <select
                        value={sortBy}
                        aria-label="Sort projects"
                        onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
                        className="h-9 rounded-xl border border-line bg-white/5 px-3 text-xs text-white"
                    >
                        <option value="updated_desc" className="bg-obsidian-900">Last Modified</option>
                        <option value="created_desc" className="bg-obsidian-900">Newest First</option>
                        <option value="name_asc" className="bg-obsidian-900">Name (A-Z)</option>
                        <option value="name_desc" className="bg-obsidian-900">Name (Z-A)</option>
                        <option value="shots_desc" className="bg-obsidian-900">Most Shots</option>
                    </select>
                </div>
                <span className="rounded-full border border-line bg-gold-400/[0.05] px-3 py-1 text-xs text-gold-200/80">
                    Showing {filteredProjects.length}
                </span>
            </div>}

            {filteredProjects.length === 0 ? (
                <div className="lux-fade flex h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-[#0f110f] text-center text-[#a3a59a]">
                    <p className="text-sm">No projects match this search.</p>
                    <p className="mt-1 text-xs text-white/45">Try another keyword or change sort.</p>
                </div>
            ) : (
                <div className="lux-stagger grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                    {filteredProjects.map((project, index) => (
                <div key={project.id} className="group relative h-full" style={{ "--i": Math.min(index, 12) } as React.CSSProperties}>
                <div className="absolute right-3 top-3 z-10 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                    <DeleteProjectButton id={project.id} name={project.name} />
                </div>
                <Link href={`/dashboard/projects/${project.id}`} className="block h-full rounded-3xl">
                    <Card className="lux-lift lux-spotlight h-full gap-3 overflow-hidden rounded-3xl py-0 pb-4 text-white transition-colors group-hover:border-gold-400/35">
                        <div className="relative aspect-[16/7] overflow-hidden border-b border-line bg-white/[0.02]">
                            {project.thumbnail_url && !failed.has(project.id) ? (
                                project.thumbnail_url.endsWith(".mp4") ? (
                                    <video
                                        src={`/api/media/proxy?url=${encodeURIComponent(project.thumbnail_url)}`}
                                        className="h-full w-full object-cover transition-transform duration-[1400ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06]"
                                        muted
                                        loop
                                        playsInline
                                        autoPlay
                                        ref={(video) => {
                                            // It may have failed before the page became interactive.
                                            if (video?.error) coverFailed(project.id)
                                        }}
                                        preload="metadata"
                                        onError={() => coverFailed(project.id)}
                                    />
                                ) : (
                                    <Image
                                        src={project.thumbnail_url}
                                        alt={project.name}
                                        fill
                                        sizes="(max-width: 1280px) 100vw, 33vw"
                                        className="object-cover transition-transform duration-[1400ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06]"
                                        loading="lazy"
                                        onError={() => coverFailed(project.id)}
                                    />
                                )
                            ) : (
                                <ProjectPoster name={project.name} seed={project.id} />
                            )}
                            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
                            <div className="absolute inset-0 flex items-end justify-between p-4">
                                <Badge className={project.status === "active" ? "border border-[#b6ddd3]/35 bg-[#b6ddd3]/10 capitalize text-[#d6efe8] backdrop-blur-md" : "border border-line bg-black/40 capitalize text-white/80 backdrop-blur-md"}>
                                    {project.status}
                                </Badge>
                            </div>
                        </div>
                        <CardHeader className="pb-1">
                            <CardTitle className="line-clamp-1 text-lg font-normal transition-colors duration-300 group-hover:text-gold-100">{project.name}</CardTitle>
                        </CardHeader>
                        <CardContent className="pb-4">
                            <p className="line-clamp-2 text-sm leading-relaxed text-[#a3a59a]">
                                {project.description || `${project.scene_count ? `${project.scene_count} scene${project.scene_count === 1 ? "" : "s"}` : "Empty so far"}. Open it to ${project.shot_count ? "keep building" : project.scene_count ? "add your first shot" : "add your first scene"}.`}
                            </p>
                        </CardContent>
                        <CardFooter className="flex items-center gap-1.5 text-[12px] text-[#a3aab4]">
                            <Layers className="h-3.5 w-3.5 text-gold-300/70" />
                            {project.scene_count ?? 0} scene{project.scene_count === 1 ? "" : "s"} · {project.shot_count ?? 0} shot{project.shot_count === 1 ? "" : "s"}
                            <span className="ml-auto inline-flex items-center gap-1"><Clock4 className="h-3.5 w-3.5" />{new Date(project.updated_at || project.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                        </CardFooter>
                    </Card>
                </Link>
                </div>
                    ))}
                </div>
            )}
            {limit && projects.length > limit ? (
                <Link href="/dashboard/projects" className="mx-auto flex w-fit items-center gap-2 rounded-full border border-gold-400/25 bg-white/[0.03] px-5 py-2.5 text-[13px] text-gold-100 transition hover:border-gold-400/50 hover:bg-gold-400/[0.08]">
                    See all {projects.length} projects <ArrowUpRight className="size-4" />
                </Link>
            ) : null}
        </div>
    )
}

const POSTER_TONES = [
    ["#3a2a14", "#d9c08a"], ["#13252a", "#8fd3d0"], ["#2a1424", "#e3a1c4"],
    ["#1a1f33", "#a9b8ff"], ["#2b1d12", "#f0a96b"], ["#14261a", "#9fd9a8"],
] as const

/** A project without footage gets its own poster: a tinted gradient keyed to the project and its initials. */
function ProjectPoster({ name, seed }: { name: string; seed: string }) {
    const hash = [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)
    const [deep, glow] = POSTER_TONES[hash % POSTER_TONES.length]
    const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? "").join("") || "V"
    return (
        <div
            className="absolute inset-0 grid place-items-center transition-transform duration-[1400ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04]"
            style={{ background: `radial-gradient(70% 90% at ${20 + (hash % 60)}% 10%, ${glow}33, transparent 60%), radial-gradient(60% 80% at 90% 100%, ${glow}1f, transparent 70%), linear-gradient(160deg, ${deep}, #0b0c0b 75%)` }}
        >
            <span className="lux-serif select-none text-[64px] leading-none tracking-tight opacity-80" style={{ color: glow, textShadow: `0 0 40px ${glow}55` }}>{initials}</span>
        </div>
    )
}
