import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';
import { ErrorStatePanel } from '@/interface/components/ui/state-panels';
import Link from "next/link";
import { Metadata } from "next";
import { CreateProjectDialog } from "@/interface/components/dashboard/CreateProjectDialog";
import { getProjects } from "@/core/actions/projects";
import { getScenes } from "@/core/actions/scenes";
import { STUDIO_ENABLED } from "@/core/config/feature-flags";
import { ArrowRight } from "@/interface/components/ui/icons";
import { DeleteProjectButton } from "@/interface/components/dashboard/DeleteProjectButton";
import { WorkspaceHeading } from "@/interface/components/layout/WorkspaceHeading";

export const metadata: Metadata = {
    title: "Scene Studio",
};

export default async function StudioPage() {
    if (!STUDIO_ENABLED) {
        return (
            <div className="workspace-page">
                <WorkspaceHeading
                    label="Scene Studio"
                    title="Scene Studio is closed for now"
                    description="We're still getting it ready. You can make films and single shots in Create."
                    actions={<Link href="/dashboard/fast-video" className="workspace-primary-link">Go to Create</Link>}
                />
            </div>
        );
    }

    // Studio always opens on your work (projects and recent scenes); it never jumps into a scene.
    const projectsResult = await getProjects();
    const projects = projectsResult.data || [];

    const sceneBatches = await Promise.all(
        projects.slice(0, 12).map(async (project) => {
            const scenesResult = await getScenes(project.id);
            return {
                projectId: project.id,
                scenes: scenesResult.data || [],
                loaded: !scenesResult.error,
            };
        })
    );

    const sceneMap = new Map(sceneBatches.filter(entry => entry.loaded).map((entry) => [entry.projectId, entry.scenes]));
    const projectById = new Map(projects.map((project) => [project.id, project]));
    const recentScenes = sceneBatches
        .flatMap((entry) => {
            const project = projectById.get(entry.projectId);
            return entry.scenes.map((scene) => ({
                ...scene,
                projectId: entry.projectId,
                projectName: project?.name || "Project",
            }));
        })
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(0, 6);

    const openLink = "inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-ground-2 px-4 text-[14px] font-medium text-ink-1 transition-colors hover:bg-gold-400 hover:text-on-gold"
    const quietLink = "inline-flex min-h-11 items-center px-2 text-[14px] text-quiet transition-colors hover:text-ink-1"

    return (
        <div className="workspace-page">
            <WorkspaceHeading
                label="SCENE STUDIO"
                title="Build your film, shot by shot."
                description="Plan the scenes, pick the best image for every shot, then bring each one to life."
                actions={<>{SIMPLE_STUDIO && <Link href="/dashboard/projects" className={quietLink}>All projects</Link>}<CreateProjectDialog /></>}
            />

            {projectsResult.error ? (
                <ErrorStatePanel title="Projects couldn’t load" description="Refresh to try again. Your saved scenes are unchanged." />
            ) : projects.length === 0 ? (
                <section className="space-y-4">
                    <ol className="grid gap-3 md:grid-cols-3">
                        {[
                            { step: "1", title: "Start a project", body: "Give it a name, like “Summer lookbook” or “Episode 1”." },
                            { step: "2", title: "Add your scenes", body: "One scene per place or moment in your story." },
                            { step: "3", title: "Build each shot", body: "Describe it, choose the best image, then animate it into video." },
                        ].map(({ step, title, body }) => (
                            <li key={step} className="flex gap-4 border-t border-white/10 pt-5">
                                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ground-2 text-[15px] text-ink-1">{step}</span>
                                <span>
                                    <span className="block text-[16px] font-medium text-ink-1">{title}</span>
                                    <span className="mt-1 block text-[14px] leading-snug text-quiet">{body}</span>
                                </span>
                            </li>
                        ))}
                    </ol>
                    <p className="text-[14px] text-quiet">
                        Just want one clip? <Link href="/dashboard/fast-video" className="text-gold-200 underline decoration-gold-400/40 underline-offset-4 hover:text-gold-50">Use Quick video instead</Link>.
                    </p>
                </section>
            ) : null}

            {recentScenes.length > 0 ? (
                <section className="mb-12 space-y-5">
                    <div>
                        <h2 className="text-[22px] text-ink-1">Recent scenes</h2>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {recentScenes.map((scene) => (
                            <Link
                                key={scene.id}
                                href={`/dashboard/projects/${scene.projectId}/scenes/${scene.id}`}
                                className="lux-lift group flex flex-col gap-2 rounded-[20px] bg-ground-1 p-5"
                            >
                                <span className="text-[13px] text-quiet">{scene.projectName}</span>
                                <span className="line-clamp-1 text-[17px] text-ink-1">{scene.name}</span>
                                {scene.description ? <span className="line-clamp-2 text-[14px] text-quiet">{scene.description}</span> : null}
                                <span className="mt-1 flex items-center justify-between text-[13px] text-quiet">
                                    {new Date(scene.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                                    <span className="inline-flex items-center gap-1 text-gold-200 transition-transform group-hover:translate-x-0.5">Open scene <ArrowRight className="size-4" /></span>
                                </span>
                            </Link>
                        ))}
                    </div>
                </section>
            ) : null}

            {projects.length > 0 ? (
                <section className="mb-12 space-y-5">
                    <div>
                        <h2 className="text-[22px] text-ink-1">Projects <span className="text-[15px] text-quiet">{projects.length}</span></h2>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {projects.map((project) => {
                            const scenes = sceneMap.get(project.id);
                            const firstScene = scenes?.[0];
                            return (
                                <article key={project.id} className="lux-lift flex flex-col gap-3 rounded-[20px] bg-ground-1 p-5">
                                    <div>
                                        <h3 className="line-clamp-1 text-[18px] text-ink-1">{project.name}</h3>
                                        <p className="mt-1 line-clamp-2 text-[14px] text-quiet">{project.description || "No description yet."}</p>
                                    </div>
                                    <p className="text-[13px] text-quiet">{!scenes ? "Open the project to see its scenes" : scenes.length === 0 ? "No scenes yet" : `${scenes.length} scene${scenes.length === 1 ? "" : "s"}`}</p>
                                    <div className="mt-auto flex flex-wrap gap-2">
                                        {firstScene ? (
                                            <Link href={`/dashboard/projects/${project.id}/scenes/${firstScene.id}`} className={openLink}>
                                                Continue <ArrowRight className="size-4" />
                                            </Link>
                                        ) : null}
                                        <Link href={`/dashboard/projects/${project.id}`} className={firstScene ? quietLink : openLink}>
                                            {!scenes ? "Open project" : firstScene ? "All scenes" : "Add the first scene"}
                                        </Link>
                                        <span className="ml-auto self-center"><DeleteProjectButton id={project.id} name={project.name} /></span>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                </section>
            ) : null}
        </div>
    );
}
