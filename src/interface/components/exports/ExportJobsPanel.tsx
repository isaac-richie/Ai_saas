"use client"

import { SIMPLE_STUDIO, matchesDownload, type DownloadFilter } from '@/core/config/studio-navigation';
import type * as React from "react"

import { useEffect, useMemo, useState } from "react"
import { Button } from "@/interface/components/ui/button"
import {
    cancelExportJob,
    ExportJobItemRow,
    ExportJobRow,
    getExportJobItems,
    retryExportJob,
} from "@/core/actions/exports"
import { Download, Loader2, RefreshCcw } from "@/interface/components/ui/icons"
import { toast } from "sonner"
import { useRouter } from "next/navigation"

interface ExportJobsPanelProps {
    jobs: ExportJobRow[]
}

const profileLabels: Record<string, string> = {
    master_16_9: "Widescreen",
    social_9_16: "Vertical",
    square_1_1: "Square",
}

const statusLabels: Record<string, string> = {
    completed: "Ready",
    preparing: "Starting",
    processing: "Being prepared",
    queued: "Waiting",
    failed: "Didn't finish",
}

function statusClass(status: string) {
    if (status === "completed") return "text-[#b6ddd3]"
    if (status === "processing") return "text-gold-200"
    if (status === "failed") return "text-red-200"
    return "text-quiet"
}

const shortDate = (value: string) =>
    new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

const quietButton = "min-h-10 rounded-xl bg-ground-2 px-4 text-[14px] text-ink-1 hover:bg-white/15"

export function ExportJobsPanel({ jobs }: ExportJobsPanelProps) {
    const router = useRouter()
    const [filter, setFilter] = useState<DownloadFilter>("all")
    const visible = jobs.filter(job => matchesDownload(job.status, filter))
    const [expandedJobId, setExpandedJobId] = useState<string | null>(null)
    const [itemsByJob, setItemsByJob] = useState<Record<string, ExportJobItemRow[]>>({})
    const [loadingItemsFor, setLoadingItemsFor] = useState<string | null>(null)
    const [actioningJobId, setActioningJobId] = useState<string | null>(null)
    const [processingQueue, setProcessingQueue] = useState(false)

    const stats = useMemo(() => {
        return jobs.reduce(
            (acc, job) => {
                acc.total += 1
                if (job.status === "completed") acc.completed += 1
                else if (job.status === "failed") acc.failed += 1
                else if (job.status === "processing" || job.status === "preparing") acc.processing += 1
                else acc.queued += 1
                return acc
            },
            { total: 0, queued: 0, processing: 0, completed: 0, failed: 0 }
        )
    }, [jobs])

    useEffect(() => {
        const hasActive = jobs.some((job) => matchesDownload(job.status, "active"))
        if (!hasActive) return

        const timer = window.setInterval(() => {
            router.refresh()
        }, 20000)

        return () => window.clearInterval(timer)
    }, [jobs, router])

    const handleToggleItems = async (jobId: string) => {
        if (expandedJobId === jobId) {
            setExpandedJobId(null)
            return
        }

        setExpandedJobId(jobId)
        if (itemsByJob[jobId]) return

        setLoadingItemsFor(jobId)
        const res = await getExportJobItems(jobId).catch(() => ({
            data: [], error: "Couldn't load the files. Check your connection and try again.",
        }))
        setLoadingItemsFor(current => current === jobId ? null : current)

        if (res.error) {
            toast.error(res.error)
            return
        }

        setItemsByJob((prev) => ({ ...prev, [jobId]: res.data || [] }))
    }

    const handleRetry = async (jobId: string) => {
        setActioningJobId(jobId)
        const res = await retryExportJob(jobId).catch(() => ({
            error: "Couldn't confirm the change. Refresh to check the export status.",
        }))
        setActioningJobId(current => current === jobId ? null : current)

        if (res.error) {
            toast.error(res.error)
            return
        }

        toast.success("Export re-queued")
        window.location.reload()
    }

    const handleProcessQueue = async (jobId?: string) => {
        setProcessingQueue(true)
        try {
            const response = await fetch("/api/exports/worker", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(jobId ? { jobId, limit: 1 } : { limit: 3 }),
            })
            const data = await response.json()
            if (!response.ok) {
                toast.error(data?.error || "Failed to process export queue")
                return
            }

            const processed = Number(data?.processed || 0)
            if (processed > 0) {
                toast.success(`Processed ${processed} export job(s)`)
            } else {
                toast.message(data?.message || "No queued exports")
            }
            window.location.reload()
        } catch {
            toast.error("Failed to process export queue")
        } finally {
            setProcessingQueue(false)
        }
    }

    const handleCancel = async (jobId: string) => {
        setActioningJobId(jobId)
        const res = await cancelExportJob(jobId).catch(() => ({
            error: "Couldn't confirm the change. Refresh to check the export status.",
        }))
        setActioningJobId(current => current === jobId ? null : current)

        if (res.error) {
            toast.error(res.error)
            return
        }

        toast.success("Export removed")
        window.location.reload()
    }

    if (jobs.length === 0) {
        return (
            <section className="lux-rise studio-panel flex flex-col items-start py-10 md:p-10">
                <h3 className="text-[22px] text-ink-1">No downloads yet</h3>
                <p className="mt-2 max-w-sm text-[15px] text-quiet">In My videos, tap Select, choose a few videos, then Export. Your files get prepared here.</p>
                <a href="/dashboard/gallery" className="workspace-primary-link mt-6">Go to My videos</a>
            </section>
        )
    }

    return (
        <div className="space-y-4">
            {(!SIMPLE_STUDIO || stats.queued > 0 || stats.processing > 0) && <section className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[14px] text-quiet">Files are prepared one at a time. You can start the next one now.</p>
                <div className="flex items-center gap-2">
                    <Button
                        size="sm"
                        variant="ghost"
                        className={quietButton}
                        onClick={() => router.refresh()}
                    >
                        <RefreshCcw className="h-4 w-4" />
                        Refresh
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        className={quietButton}
                        onClick={() => handleProcessQueue()}
                        disabled={processingQueue || !stats.queued}
                    >
                        {processingQueue ? <Loader2 className="h-4 w-4 animate-spin" /> : "Prepare now"}
                    </Button>
                </div>
            </section>}

            {SIMPLE_STUDIO ? (
                <div role="group" aria-label="Download status" className="flex flex-wrap gap-2">
                    {([
                        ["all", "All", stats.total],
                        ["completed", "Ready", stats.completed],
                        ["active", "In progress", stats.processing + stats.queued],
                        ["failed", "Failed", stats.failed],
                    ] as const).map(([key, title, count]) => (
                        <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={key === filter}
                            className="min-h-11 rounded-full border border-line px-3 text-sm text-quiet aria-pressed:border-gold-300/40 aria-pressed:text-gold-200">
                            {title} · {count}
                        </button>
                    ))}
                </div>
            ) : <p className="text-[15px] text-quiet">
                {[
                    `${stats.total} in total`,
                    stats.processing ? `${stats.processing} being prepared` : "",
                    stats.queued ? `${stats.queued} waiting` : "",
                    stats.completed ? `${stats.completed} ready` : "",
                    stats.failed ? `${stats.failed} failed` : "",
                ].filter(Boolean).join(" · ")}
            </p>}

            <section className="lux-stagger space-y-3">
                {!visible.length && <p role="status" className="text-quiet">No downloads with this status. <button type="button" className="underline" onClick={() => setFilter("all")}>Show all</button></p>}
                {visible.map((job, jobIndex) => {
                    const items = itemsByJob[job.id] || []
                    const isExpanded = expandedJobId === job.id
                    const isBusy = actioningJobId === job.id
                    const projectName = Array.isArray(job.projects) ? job.projects[0]?.name : job.projects?.name
                    return (
                        <article
                            key={job.id}
                            style={{ "--i": Math.min(jobIndex, 10) } as React.CSSProperties}
                            className="relative rounded-[20px] bg-ground-1 p-5 text-white"
                        >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 space-y-1.5">
                                    <h2 className="text-[17px] text-ink-1">{projectName || "Your export"}</h2>
                                    <p className="text-[14px] text-quiet">
                                        <span className={statusClass(job.status)}>{statusLabels[job.status] || job.status}</span>
                                        {" · "}{profileLabels[job.profile] || job.profile}{" · "}{shortDate(job.updated_at)}
                                    </p>
                                    {job.status === "processing" ? (
                                    <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-white/[0.06]">
                                        <div
                                            className="h-full rounded-full bg-gold-400 transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                                            style={{ width: `${Math.max(0, Math.min(100, job.progress || 0))}%` }}
                                        />
                                    </div>
                                    ) : null}
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        className={quietButton}
                                        onClick={() => handleToggleItems(job.id)}
                                    >
                                        {isExpanded ? "Hide clips" : "Show clips"}
                                    </Button>
                                    {(job.status === "queued" || job.status === "processing") && (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className={quietButton}
                                            onClick={() => handleProcessQueue(job.id)}
                                            disabled={processingQueue}
                                        >
                                            {processingQueue ? <Loader2 className="h-4 w-4 animate-spin" /> : "Prepare now"}
                                        </Button>
                                    )}
                                    {job.status === "failed" && (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className={quietButton}
                                            onClick={() => handleRetry(job.id)}
                                            disabled={isBusy}
                                        >
                                            {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Retry"}
                                        </Button>
                                    )}
                                    {(job.status === "queued" || job.status === "failed") && (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className={quietButton}
                                            onClick={() => handleCancel(job.id)}
                                            disabled={isBusy}
                                        >
                                            {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Remove"}
                                        </Button>
                                    )}
                                </div>
                            </div>

                            {job.output_url && (
                                <div className="mt-3 flex flex-wrap gap-2">
                                    <a
                                        href={`/api/media/proxy?url=${encodeURIComponent(job.output_url)}&filename=${encodeURIComponent(`visiowave-export-${(profileLabels[job.profile] || job.profile).replace(/[^a-zA-Z0-9]/g, "-")}.${job.output_url.endsWith(".json") ? "json" : "mp4"}`)}`}
                                        download
                                        className="inline-flex min-h-10 items-center rounded-xl bg-gold-400 px-4 text-[14px] font-semibold text-on-gold transition-colors hover:bg-gold-300"
                                    >
                                        <Download className="mr-1.5 h-3.5 w-3.5" />
                                        Download
                                    </a>
                                    <a
                                        href={job.output_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex min-h-10 items-center rounded-xl bg-ground-2 px-4 text-[14px] text-ink-1 transition-colors hover:bg-white/15"
                                    >
                                        Open in a new tab
                                    </a>
                                </div>
                            )}

                            {isExpanded && (
                                <div className="mt-4 rounded-xl bg-ground-0 p-3">
                                    {loadingItemsFor === job.id ? (
                                        <div className="flex items-center gap-2 text-[14px] text-quiet">
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                            Loading clips…
                                        </div>
                                    ) : items.length === 0 ? (
                                        <div className="text-[14px] text-quiet">No clips found for this file.</div>
                                    ) : (
                                        <div className="space-y-2">
                                            {items.map((item, index) => (
                                                <div
                                                    key={item.id}
                                                    className="flex flex-wrap items-center justify-between gap-2 px-1 py-1.5 text-[14px]"
                                                >
                                                    <div className="text-white/75">
                                                        Clip {index + 1}{item.source_url ? "" : " · original is missing"}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className={statusClass(item.status)}>{statusLabels[item.status] || item.status}</span>
                                                        {item.output_url ? (
                                                            <a
                                                                href={item.output_url}
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                className="px-2 py-1 text-gold-200 underline underline-offset-4 hover:text-gold-100"
                                                            >
                                                                Open
                                                            </a>
                                                        ) : null}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </article>
                    )
                })}
            </section>
        </div>
    )
}
