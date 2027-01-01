"use client"

import type { FormEvent, RefObject } from "react"
import { Button } from "@/interface/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/interface/components/ui/dialog"
import { Input } from "@/interface/components/ui/input"
import { Label } from "@/interface/components/ui/label"
import { Textarea } from "@/interface/components/ui/textarea"
import { useState } from "react"
import { createProject } from "@/core/actions/projects"
import { Loader2, Plus } from "@/interface/components/ui/icons"
import { useRouter } from "next/navigation"

export function CreateProjectDialog({ fromSearch = false, returnFocus, onDismiss }: { fromSearch?: boolean; returnFocus?: RefObject<HTMLButtonElement | null>; onDismiss?: () => void }) {
    const [open, setOpen] = useState(fromSearch)
    const [error, setError] = useState("")
    const [loading, setLoading] = useState(false)
    const router = useRouter()

    function changeOpen(next: boolean) {
        if (loading) return
        setError("")
        setOpen(next)
        if (!next) onDismiss?.()
    }

    async function onSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (loading) return
        setLoading(true)
        setError("")
        try {
            const res = await createProject(new FormData(event.currentTarget))
            if (res.error || !res.data) {
                setError(res.error || "Couldn't create the project.")
                return
            }
            changeOpen(false)
            if (fromSearch) router.push('/dashboard/projects/' + res.data.id)
            else router.refresh()
        } catch {
            setError("Couldn't confirm the save. Check Projects before trying again.")
        } finally {
            setLoading(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={changeOpen}>
            {!fromSearch && <DialogTrigger asChild>
                <Button data-tour="create-project" className="min-h-11 rounded-xl border border-gold-300/40 bg-gold-400/[0.1] text-gold-50 hover:bg-gold-400/[0.18]">
                    <Plus className="mr-2 h-4 w-4" />
                    New project
                </Button>
            </DialogTrigger>}
            <DialogContent onCloseAutoFocus={event => { if (returnFocus?.current) { event.preventDefault(); returnFocus.current.focus() } }} className="max-h-[90dvh] overflow-y-auto sm:max-w-[425px] border-line bg-obsidian-800 text-white">
                <form onSubmit={onSubmit} autoComplete="off">
                    <DialogHeader>
                        <DialogTitle>New project</DialogTitle>
                        <DialogDescription className="text-quiet">
                            A project holds the scenes and shots of one film. You can rename it later.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="grid gap-2">
                            <Label htmlFor="name" className="text-white/85">Name</Label>
                            <Input
                                id="name"
                                name="name"
                                autoComplete="new-password"
                                placeholder="e.g. Summer lookbook"
                                required
                                className="rounded-xl border-line bg-white/5 text-white placeholder:text-white/35"
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="description" className="text-white/85">What is it about? (optional)</Label>
                            <Textarea
                                id="description"
                                name="description"
                                autoComplete="off"
                                placeholder="e.g. A 30-second fashion film shot at golden hour"
                                className="rounded-xl border-line bg-white/5 text-white placeholder:text-white/35"
                            />
                        </div>
                    </div>
                    {error && <p role="alert" className="mb-4 text-sm text-rose-200">{error}</p>}
                    <DialogFooter>
                        <Button type="submit" disabled={loading} className="rounded-xl border border-line bg-white/10 text-white hover:bg-gold-400/[0.12] hover:text-gold-50">
                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create project
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
