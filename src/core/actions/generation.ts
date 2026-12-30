"use server";

import { videoModelOffMessage } from "@/core/config/kie-video-models";
import { createClient } from "@/infrastructure/supabase/server";
import { ProviderFactory } from "@/infrastructure/ai/factory";
import { decrypt } from "@/core/utils/security/encryption";
import { assemblePrompt } from "@/core/utils/prompts/builder";
import { revalidatePath } from "next/cache";
import * as ShotRepo from "@/infrastructure/repositories/shot.repository";
import { Database } from "@/core/types/db";
import { normalizeGenerationError } from "@/core/utils/ai/error-normalization";
import { attachReservationToTask, reserveUsageQuota, settleReservationForTask, settleUsageQuota } from "@/core/services/billing";
import { enforcePromptCompliance } from "@/core/utils/ai/prompt-compliance";
import { copyToStorage, isTemporaryUrl, rescueTake } from "@/core/services/keep-media";
import type { GenerationResult } from "@/infrastructure/ai/types";
import { FALLBACK_KIE_IMAGE_MODEL } from "@/infrastructure/ai/providers/kie.models";
import { promptBudgetFor } from "@/core/config/prompt-limits";
import { condensePrompt } from "@/core/services/prompt-condenser";
import { withNoScreenText } from "@/core/utils/ai/screen-text";

/** 
 * Force server action re-validation to clear cached ReferenceErrors 
 */
/** Fits a prompt to the model's real budget: unchanged if it fits, AI-condensed if not, sentence-trimmed as a last resort. */
async function fitPromptForModel(prompt: string, model: string, purpose: "video" | "image"): Promise<string> {
    const budget = promptBudgetFor(model);
    if (prompt.length <= budget) return prompt;
    try {
        return (await condensePrompt(prompt, budget, purpose, { timeoutMs: 20_000 })).prompt;
    } catch {
        const cut = prompt.slice(0, budget);
        const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
        return end > budget * 0.5 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" ")).trimEnd();
    }
}

export async function __REVALIDATION_TRIGGER() {
    return "c6a6de80-6ed4-4894-8c12-a274c1a77eba";
}

// Kie first: its image model (Nano Banana Pro) accepts reference images; OpenAI (DALL·E 3) does not.
const SUPPORTED_PROVIDER_PRIORITY = ["kie", "openai"] as const;

type SupportedProviderSlug = typeof SUPPORTED_PROVIDER_PRIORITY[number];
type ProviderRow = { id: string; slug: string };
type UserKeyRow = { provider_id: string; encrypted_key: string };
type ProviderResolution = {
    slug: SupportedProviderSlug;
    providerId?: string;
    apiKey: string;
    source: "user_key" | "env";
};

type ShotOptionUpdate = Database["public"]["Tables"]["shot_generations"]["Update"];

const getSceneFromJoin = (shots: { scene_id: string } | { scene_id: string }[] | null | undefined) => {
    if (!shots) return null;
    if (Array.isArray(shots)) return shots[0] || null;
    return shots;
};

/** Our own copy of a finished file. If copying fails for now, the temporary link is kept and copied later (keep-media.ts). */
const keepMedia = async (
    supabase: Awaited<ReturnType<typeof createClient>>,
    input: { url?: string; userId: string; shotId: string; name?: string | null; kind: "image" | "video" }
) => {
    if (!input.url) return null;
    const copy = await copyToStorage(supabase, { ...input, url: input.url, name: input.name || crypto.randomUUID() });
    return copy.ok ? copy.url : input.url;
};

async function resolveAvailableProviders(
    userId: string,
    forcedSlug?: SupportedProviderSlug
): Promise<{ data: ProviderResolution[]; error?: string }> {
    const supabase = await createClient();

    const { data: providers, error: providersError } = await supabase
        .from("providers")
        .select("id, slug, is_active")
        .in("slug", [...SUPPORTED_PROVIDER_PRIORITY])
        .eq("is_active", true);

    if (providersError) {
        return { data: [], error: providersError.message };
    }

    const availableProviders = (providers ?? []) as ProviderRow[];
    const providerBySlug = new Map<SupportedProviderSlug, ProviderRow>();

    availableProviders.forEach((provider) => {
        if (provider.slug === "openai" || provider.slug === "kie") {
            providerBySlug.set(provider.slug, provider);
        }
    });

    const providerIds = availableProviders.map((provider) => provider.id);

    const { data: userKeys, error: keyError } = providerIds.length
        ? await supabase
            .from("user_api_keys")
            .select("provider_id, encrypted_key")
            .eq("user_id", userId)
            .in("provider_id", providerIds)
        : { data: [], error: null };

    if (keyError) {
        return { data: [], error: keyError.message };
    }

    const keys = (userKeys ?? []) as UserKeyRow[];

    const { data: preferenceRow } = await supabase
        .from("user_preferences")
        .select("preferred_provider_slug")
        .eq("user_id", userId)
        .maybeSingle();

    const preferredSlugRaw = preferenceRow?.preferred_provider_slug;
    const preferredSlug =
        preferredSlugRaw === "openai" || preferredSlugRaw === "kie"
            ? preferredSlugRaw
            : null;

    const orderedProviderSlugs: SupportedProviderSlug[] = forcedSlug
        ? [forcedSlug, ...SUPPORTED_PROVIDER_PRIORITY.filter((slug) => slug !== forcedSlug)]
        : preferredSlug
            ? [preferredSlug, ...SUPPORTED_PROVIDER_PRIORITY.filter((slug) => slug !== preferredSlug)]
            : [...SUPPORTED_PROVIDER_PRIORITY];

    const results: ProviderResolution[] = [];

    for (const slug of orderedProviderSlugs) {
        const provider = providerBySlug.get(slug);
        
        // Priority 1: User-provided API Keys (Requires DB provider entry for ID matching)
        if (provider) {
            const keyRow = keys.find((key) => key.provider_id === provider.id);
            if (keyRow?.encrypted_key) {
                const decrypted = decrypt(keyRow.encrypted_key);
                if (decrypted) {
                    results.push({
                        slug,
                        providerId: provider.id,
                        apiKey: decrypted,
                        source: "user_key",
                    });
                    continue;
                }
            }
        }

        // Priority 2: Environment Variables (Fallback even if DB entry is missing for Kie/OpenAI)
        if (slug === "openai" && process.env.OPENAI_API_KEY) {
            results.push({
                slug: "openai",
                providerId: provider?.id,
                apiKey: process.env.OPENAI_API_KEY,
                source: "env",
            });
        } else if (slug === "kie" && process.env.KIE_AI_API_KEY) {
            results.push({
                slug: "kie",
                providerId: provider?.id,
                apiKey: process.env.KIE_AI_API_KEY,
                source: "env",
            });
        }
    }

    if (results.length === 0) {
        return {
            data: [],
            error: "No supported provider key found. Add OpenAI or Kie.ai in Settings, or configure OPENAI_API_KEY/KIE_AI_API_KEY.",
        };
    }

    return { data: results };
}

export async function getActiveGenerationProvider() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        return { error: "Unauthorized" };
    }

    const resolved = await resolveAvailableProviders(user.id);
    if (!resolved || !resolved.data || resolved.data.length === 0) {
        return { error: resolved?.error ?? "No provider configured" };
    }

    const primary = resolved.data[0];
    return {
        data: {
            slug: primary.slug,
            source: primary.source,
        },
    };
}

export async function checkAIStatus() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) return { error: "User not authenticated" };

    const resolved = await resolveAvailableProviders(user.id);
    const availableProviders = resolved.data;
    
    if (!availableProviders.length) {
        return { error: resolved.error || "No providers available" };
    }

    const statuses: Array<{ slug: string; ok: boolean; message?: string }> = [];

    for (const p of availableProviders) {
        try {
            const provider = ProviderFactory.create(p.slug, { apiKey: p.apiKey });
            const result = await provider.ping();
            statuses.push({ slug: p.slug, ...result });
        } catch (e: unknown) {
            statuses.push({ slug: p.slug, ok: false, message: e instanceof Error ? e.message : "Provider ping failed" });
        }
    }

    return { statuses };
}

const HTTP_URL = /^https:\/\/[^\s]+$/i

/** Attached project references, then the continuity image, de-duplicated and capped. */
async function shotReferenceImageUrls(
    supabase: Awaited<ReturnType<typeof createClient>>,
    shotId: string,
    settings: Record<string, unknown>,
): Promise<string[]> {
    const urls: string[] = []
    if (typeof settings.continuity_image_url === "string" && HTTP_URL.test(settings.continuity_image_url)) {
        urls.push(settings.continuity_image_url)
    }
    const { data } = await supabase
        .from("shot_elements")
        .select("elements ( image_url )")
        .eq("shot_id", shotId)
    for (const row of (data || []) as Array<{ elements: { image_url?: string | null } | { image_url?: string | null }[] | null }>) {
        const element = Array.isArray(row.elements) ? row.elements[0] : row.elements
        const url = element?.image_url
        if (url && HTTP_URL.test(url) && !urls.includes(url)) urls.push(url)
    }
    return urls.slice(0, 8)
}

export async function generateShot(shotId: string) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        return { error: "Unauthorized" };
    }

    // 1. Fetch Shot details + Joined Scene/Project for context if needed
    // For prompt builder, we need shot attributes.
    const shot = await ShotRepo.getShotById(shotId);

    if (!shot) {
        return { error: "Shot not found" };
    }

    const settings = (shot.generation_settings as Record<string, unknown> | null) ?? {};
    const forcedProviderRaw = typeof settings.provider_slug === "string" ? settings.provider_slug : undefined;
    const forcedProvider =
        forcedProviderRaw === "openai" || forcedProviderRaw === "kie"
            ? forcedProviderRaw
            : undefined;

    const resolved = await resolveAvailableProviders(user.id, forcedProvider);
    if (!resolved.data.length) {
        return { error: resolved.error ?? "No provider configured" };
    }

    const selectionPayload = (shot.selection_payload as Record<string, unknown> | null) ?? null;
    const subject = typeof selectionPayload?.subject === "string" ? selectionPayload.subject : "";
    const selections = (selectionPayload?.selections as Record<string, { label?: string }> | undefined) ?? {};
    const prompt = shot.prompt_text
        || (subject
            ? assemblePrompt({
                subject,
                selections,
            })
            : (shot.description || ""));

    const compliance = enforcePromptCompliance({
        prompt,
        negativePrompt: typeof settings.negative_prompt === "string" ? settings.negative_prompt : undefined,
        outputType: "image",
    });

    if (compliance.blocked) {
        return { error: compliance.reason || "Prompt blocked by safety guardrails. Revise and retry." };
    }
    // GPT Image rejects prompts over ~3,000 characters; long scene descriptions are condensed first.
    compliance.prompt = await fitPromptForModel(compliance.prompt, typeof settings.model === "string" ? settings.model : "gpt-image/1.5", "image");

    // Reference images: attached project references plus the approved image this shot continues from.
    const referenceImageUrls = await shotReferenceImageUrls(supabase, shotId, settings);

    const quota = await reserveUsageQuota(supabase, user.id, "studio");
    if (!quota.allowed) {
        return { error: quota.message || "Scene Studio limit reached for your current plan." };
    }
    let quotaSettled = false;
    let providerAccepted = false;
    let submissionUncertain = false;

    // 6. Call Provider with Fallback Logic
    try {
        const variations = Math.max(1, Math.min(Number(settings.variations ?? 1), 6));
        const baseSeed = typeof settings.seed === "number" ? settings.seed : undefined;
        const seedLocked = Boolean(settings.seed_locked);

        let lastUrl: string | undefined;

        for (let i = 0; i < variations; i += 1) {
            const requestSeed = baseSeed !== undefined && !seedLocked ? baseSeed + i : baseSeed;
            let result: GenerationResult | null = null;
            let lastError: string | null = null;
            const providerErrors: string[] = [];
            let successfulProviderId: string | null = null;

            // Try available providers in order
            for (const providerInfo of resolved.data) {
                try {
                    const provider = ProviderFactory.create(providerInfo.slug, { apiKey: providerInfo.apiKey });
                    result = await provider.generate({
                        prompt: compliance.prompt,
                        negative_prompt: compliance.negativePrompt,
                        aspect_ratio: typeof settings.aspect_ratio === "string" ? settings.aspect_ratio : undefined,
                        model: typeof settings.model === "string" ? settings.model : undefined,
                        seed: typeof requestSeed === "number" ? requestSeed : undefined,
                        steps: typeof settings.steps === "number" ? settings.steps : undefined,
                        cfg_scale: typeof settings.cfg_scale === "number" ? settings.cfg_scale : undefined,
                        duration_seconds: typeof settings.duration_seconds === "number" ? settings.duration_seconds : undefined,
                        quality: typeof settings.quality === "string" ? settings.quality : undefined,
                        variations,
                        ...(referenceImageUrls.length ? { reference_image_urls: referenceImageUrls } : {}),
                    });

                    if (result.status === 'completed' || result.status === 'processing') {
                        // Successful start or completion
                        providerAccepted = true;
                        successfulProviderId = providerInfo.providerId || null;
                        if (quota.reservationId && !quotaSettled) {
                            // Still running: keep the generation reserved until the status check sees how it
                            // ended, so an image that fails or times out gives it back. Otherwise commit now.
                            const held = result.status === "processing" && result.provider_check_id
                                ? await attachReservationToTask(user.id, quota.reservationId, result.provider_check_id)
                                : false;
                            quotaSettled = held || await settleUsageQuota(user.id, quota.reservationId, true);
                        }
                        break;
                    }

                    // If it failed, check if it's a safety rejection to justify moving to the next provider
                    const errorMsg = result.error || "Unknown error";
                    providerErrors.push(errorMsg);
                    const { isSafetyRejection } = await import("@/core/utils/ai/error-normalization");
                    
                    if (isSafetyRejection(errorMsg)) {
                        console.warn(`[Fallback] Provider ${providerInfo.slug} rejected prompt due to safety policy. Trying next provider...`);
                        lastError = errorMsg;
                        continue;
                    } else {
                        // If it's a hard technical error, we might want to fail or try next anyway. 
                        // For now, let's try next for ANY failure to maximize success.
                        lastError = errorMsg;
                        continue;
                    }
                } catch (e: unknown) {
                    submissionUncertain = true;
                    lastError = e instanceof Error ? e.message : "Provider request failed";
                    providerErrors.push(lastError);
                    continue;
                }
            }

            if (!result || result.status === 'failed') {
                if (quota.reservationId && !providerAccepted && !submissionUncertain) {
                    await settleUsageQuota(user.id, quota.reservationId, false);
                }
                // A provider out of credits explains the failure better than a fallback's own error.
                const billingError = providerErrors.find((message) => /credit|balance|insufficient|quota|top up/i.test(message));
                return {
                    error: submissionUncertain && !providerAccepted
                        ? `The provider response was interrupted; this job may have started. Do not submit it again yet. Request ${quota.reservationId}.`
                        : billingError
                            ? "Image generation is paused: the image service is out of credits. Please try again shortly."
                            : normalizeGenerationError(
                                providerErrors[0] || result?.error || lastError || undefined,
                                "Generation failed after all provider attempts."
                            ),
                };
            }

            const stableUrl = await keepMedia(supabase, {
                url: result.url,
                userId: user.id,
                shotId,
                kind: "image",
            });

            const { error: saveError } = await supabase.from("shot_generations").insert({
                shot_id: shotId,
                prompt: compliance.prompt,
                negative_prompt: compliance.negativePrompt,
                seed: typeof requestSeed === "number" ? requestSeed : null,
                cfg_scale: typeof settings.cfg_scale === "number" ? settings.cfg_scale : null,
                steps: typeof settings.steps === "number" ? settings.steps : null,
                model_version: typeof settings.model === "string" ? settings.model : null,
                provider_id: successfulProviderId,
                status: result.status,
                output_url: stableUrl,
                parameters: {
                    ...settings,
                    task_id: result.provider_check_id || null,
                    output_type: "image",
                    // Exactly which reference files were sent with this take.
                    reference_image_urls: referenceImageUrls,
                    image_model: (result as { debug?: { model?: string } }).debug?.model ?? null,
                },
            });

            if (saveError) console.error("Failed to save generation result:", saveError);
            lastUrl = stableUrl || result.url;
        }

        const { data: scene } = await supabase
            .from("scenes")
            .select("id, project_id")
            .eq("id", shot.scene_id)
            .single();

        if (scene?.project_id) {
            revalidatePath(`/dashboard/projects/${scene.project_id}/scenes/${scene.id}`, "page");
        }

        return { success: true, url: lastUrl };

    } catch (err: unknown) {
        if (quota.reservationId && !providerAccepted && !submissionUncertain) {
            await settleUsageQuota(user.id, quota.reservationId, false);
        }
        const message = normalizeGenerationError(err instanceof Error ? err.message : undefined, "Generation failed");
        return { error: message };
    }
}

export async function generateVideoShot(
    shotOptionId: string,
    options?: { customPrompt?: string; useSourceImage?: boolean; model?: string; durationSeconds?: number }
) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        return { error: "Unauthorized" };
    }

    // 1. Fetch the underlying shot_option to get the image URL and original Prompt
        const { data: shotOption, error: optionError } = await supabase
        .from("shot_generations")
        .select(`
            *,
            shots!shot_generations_shot_id_fkey (
                id,
                scene_id
            )
        `)
        .eq("id", shotOptionId)
        .single();

    if (optionError || !shotOption) {
        return { error: "Original shot image not found." };
    }

    const shouldUseSourceImage = options?.useSourceImage !== false;
    if (shouldUseSourceImage && !shotOption.output_url) {
        return { error: "Cannot generate video from a shot option without an image." };
    }

    // 2. Fetch User Keys & force kie provider resolution
    const { data: providerRow } = await supabase
        .from("providers")
        .select("id, slug")
        .eq("slug", "kie")
        .eq("is_active", true)
        .maybeSingle();

    let apiKey = process.env.KIE_AI_API_KEY;

    // Check user keys if env key is missing and provider exists in DB
    if (!apiKey && providerRow?.id) {
        const { data: userKey } = await supabase
            .from("user_api_keys")
            .select("encrypted_key")
            .eq("user_id", user.id)
            .eq("provider_id", providerRow.id)
            .single();

        if (userKey?.encrypted_key) {
            apiKey = decrypt(userKey.encrypted_key) || undefined;
        }
    }

    if (!apiKey) {
        return { error: "Kie.ai API key missing. Add it to .env.local or settings." };
    }

    const rawPrompt = options?.customPrompt?.trim() || shotOption.prompt || "cinematic scene";
    const compliance = enforcePromptCompliance({
        prompt: rawPrompt,
        outputType: "video",
    });

    if (compliance.blocked) {
        return { error: compliance.reason || "Prompt blocked by safety guardrails. Revise and retry." };
    }

    const basePrompt = compliance.prompt;
    const optionParameters = (shotOption.parameters as Record<string, unknown> | null) ?? null;
    const configuredModel =
        options?.model?.trim()
        || (typeof optionParameters?.video_model === "string" ? optionParameters.video_model : undefined)
        || (typeof optionParameters?.model === "string" ? optionParameters.model : undefined)
        || undefined;
    const modelOff = videoModelOffMessage(configuredModel);
    if (modelOff) return { error: modelOff };
    // Each model reads a different amount (Kling 3.0: 2,500). Longer prompts are condensed by the AI
    // director, never cut off mid-sentence; a sentence-boundary trim is the last resort.
    // Studio animations get the same rule: spoken or sung words are heard, never painted as captions.
    const promptText = withNoScreenText(await fitPromptForModel(basePrompt, configuredModel ?? "kling-3.0/video", "video"), typeof options?.durationSeconds === "number" ? options.durationSeconds : 5);

    const quota = await reserveUsageQuota(supabase, user.id, "studio");
    if (!quota.allowed) {
        return { error: quota.message || "Scene Studio limit reached for your current plan." };
    }

    let submissionStarted = false;
    try {
        const provider = ProviderFactory.create("kie", { apiKey: apiKey });

        // Use the output_url of the previous option as the input image prompt.
        submissionStarted = true;
        const result = await provider.generate({
            prompt: promptText,
            negative_prompt: compliance.negativePrompt,
            image_prompt: shouldUseSourceImage ? shotOption.output_url : undefined,
            output_type: "video",
            model: configuredModel,
            duration_seconds: typeof options?.durationSeconds === "number" ? options.durationSeconds : 5,
            is_generate_audio: true,
        });

        if (result.status === 'failed') {
            if (quota.reservationId) await settleUsageQuota(user.id, quota.reservationId, false);
            return { error: normalizeGenerationError(result.error, "Generation failed") };
        }

        if (quota.reservationId) await settleUsageQuota(user.id, quota.reservationId, true);

        if (process.env.NODE_ENV !== "production") {
            console.log(`\n\n=== KIE.AI VIDEO TASK STARTED ===\nTASK ID: ${result.provider_check_id}\n=================================\n\n`);
        }

        const stableUrl = await keepMedia(supabase, {
            url: result.url,
            userId: user.id,
            shotId: shotOption.shot_id,
            kind: "video",
        });

        const { error: saveError } = await supabase.from("shot_generations").insert({
            shot_id: shotOption.shot_id, // Linked to the same generic shot
            prompt: promptText,
            negative_prompt: compliance.negativePrompt,
            provider_id: providerRow ? providerRow.id : null,
            status: result.status,
            output_url: stableUrl || result.url || null, // Async providers can return no URL at creation time
            parameters: {
                task_id: result.provider_check_id,
                use_source_image: shouldUseSourceImage,
                model: configuredModel || null,
                duration_seconds: typeof options?.durationSeconds === "number" ? options.durationSeconds : 5,
            } // Store in JSONB column
        });

        if (saveError) console.error("Failed to save generation result:", saveError);

        const scene = getSceneFromJoin(shotOption.shots);

        if (scene) {
            const { data: sceneData } = await supabase
                .from("scenes")
                .select("id, project_id")
                .eq("id", scene.scene_id)
                .single();

            if (sceneData?.project_id) {
                revalidatePath(`/dashboard/gallery`, "page");
            }
        }

        return { success: true, status: result.status };

    } catch (err: unknown) {
        if (quota.reservationId && !submissionStarted) {
            await settleUsageQuota(user.id, quota.reservationId, false);
        }
        const message = normalizeGenerationError(err instanceof Error ? err.message : undefined, "Video generation failed");
        return { error: submissionStarted
            ? `The provider response was interrupted; this job may have started. Do not submit it again yet. Request ${quota.reservationId}. ${message}`
            : message };
    }
}

/** Kie images normally arrive in 15–60 seconds; past this a take is stopped and refunded. */
const IMAGE_TIME_LIMIT_MINUTES = 3;

export async function pollShotStatus(shotOptionId: string) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        return { error: "Unauthorized" };
    }

    // 1. Fetch the shot_option
    const { data: option, error } = await supabase
        .from("shot_generations")
        .select(`
            id, 
            shot_id,
            prompt,
            status, 
            output_url,
            parameters, 
            provider_id,
            created_at,
            shots!shot_generations_shot_id_fkey ( scene_id )
        `)
        .eq("id", shotOptionId)
        .single();

    if (error || !option) {
        // Logged, so a broken query can't leave takes spinning unnoticed again.
        if (error) console.error("Shot take lookup failed:", error.message);
        return { error: "Shot option not found" };
    }

    // If it's already done and NOT stuck pending, we don't need to poll
    if (option.status !== "processing" && option.status !== "pending") {
        // Finished, but our copy failed at the time: try again while the temporary file is there.
        if ((option.status === "completed" || option.status === "approved") && isTemporaryUrl(option.output_url)) {
            const rescue = await rescueTake(supabase, {
                id: option.id, shotId: option.shot_id, userId: user.id, url: option.output_url, createdAt: option.created_at,
                parameters: (option.parameters as Record<string, unknown> | null) ?? null,
            });
            if (rescue.state !== "waiting") revalidatePath("/dashboard/gallery", "page");
            return { data: { status: rescue.state === "lost" ? "failed" : option.status, url: rescue.url, updated: rescue.state !== "waiting" } };
        }
        return { data: { status: option.status, url: option.output_url } };
    }

    const parameters = (option.parameters as Record<string, unknown> | null) ?? null;
    const taskId = typeof parameters?.task_id === "string" ? parameters.task_id : null;
    const outputType = typeof parameters?.output_type === "string" ? parameters.output_type : "image";
    // The task the generation's reservation was linked to (a fallback retry gets a new task id).
    const reservationTaskId = typeof parameters?.reservation_task_id === "string" ? parameters.reservation_task_id : taskId;
    // A take the provider never finishes must not spin forever: images get 3 minutes, videos 20.
    const startedAt = Date.parse(String((parameters?.fallback_started_at as string | undefined) || option.created_at || ""));
    // A background Quick video has its own checks; give a slow one longer before stopping it here.
    const limitMs = (parameters?.background === true ? 24 * 60 : outputType === "video" ? 20 : IMAGE_TIME_LIMIT_MINUTES) * 60_000;
    const expired = Number.isFinite(startedAt) && Date.now() - startedAt > limitMs;
    const giveUp = async () => {
        const message = `The ${outputType === "video" ? "video" : "image"} service took too long on this take, so it was stopped. Try again; most ${outputType === "video" ? "videos finish in under 5 minutes" : "images finish in under a minute"}.`;
        await supabase.from("shot_generations").update({ status: "failed", output_url: null, parameters: { ...(parameters || {}), error: message, timed_out: true } }).eq("id", option.id);
        if (reservationTaskId) await settleReservationForTask(user.id, reservationTaskId, false);
        return { data: { status: "failed", url: null, updated: true, error: message } };
    };
    if (!taskId) {
        const updatePayload: ShotOptionUpdate = {
            status: "failed",
            output_url: null,
            parameters: { ...(parameters || {}), error: "No task_id found to poll" },
        };
        await supabase
            .from("shot_generations")
            .update(updatePayload)
            .eq("id", option.id);

        return { data: { status: "failed", url: null, updated: true } };
    }

    // 2. Resolve Provider & Key
    let slug = "kie"; // Fallback
    if (option.provider_id) {
        const { data: providerRow } = await supabase
            .from("providers")
            .select("slug")
            .eq("id", option.provider_id)
            .single();
        if (providerRow?.slug) {
            slug = providerRow.slug;
        }
    }

    let apiKey = process.env.KIE_AI_API_KEY; // Default for Kie

    if (slug === "kie" && !apiKey && option.provider_id) {
        const { data: userKey } = await supabase
            .from("user_api_keys")
            .select("encrypted_key")
            .eq("user_id", user.id)
            .eq("provider_id", option.provider_id)
            .single();

        if (userKey?.encrypted_key) {
            apiKey = decrypt(userKey.encrypted_key) || undefined;
        }
    }

    if (!apiKey) {
        if (expired) return giveUp();
        return { error: "Provider API key missing during polling." };
    }

    // 3. Poll provider
    try {
        const provider = ProviderFactory.create(slug, { apiKey: apiKey });

        if (!provider.checkStatus) {
            if (expired) return giveUp();
            return { error: "Provider does not support async polling." };
        }

        const rawResult = await provider.checkStatus(taskId);
        const waitingForUrl = rawResult.status === "completed" && !rawResult.url;
        const result =
            waitingForUrl
                ? {
                    ...rawResult,
                    status: "processing" as const,
                }
                : rawResult;

        if (result.status === "processing" && expired) return giveUp();
        const shouldUpdate = result.status !== option.status || Boolean(result.url);

        // GPT Image can be rate-limited: retry that one take on Nano Banana Pro once, quietly.
        const imageModel = typeof parameters?.image_model === "string" ? parameters.image_model : "";
        if (result.status === "failed" && outputType === "image" && slug === "kie" && imageModel.startsWith("gpt-image") && !parameters?.fallback_from) {
            const references = Array.isArray(parameters?.reference_image_urls)
                ? (parameters.reference_image_urls as unknown[]).filter((url): url is string => typeof url === "string")
                : [];
            const retry = await provider.generate({
                prompt: option.prompt || "",
                model: FALLBACK_KIE_IMAGE_MODEL,
                output_type: "image",
                aspect_ratio: typeof parameters?.aspect_ratio === "string" ? parameters.aspect_ratio : undefined,
                ...(references.length ? { reference_image_urls: references } : {}),
            });
            if (retry.status === "processing" && retry.provider_check_id) {
                await supabase.from("shot_generations").update({
                    status: "processing",
                    parameters: {
                        ...(parameters || {}),
                        task_id: retry.provider_check_id,
                        reservation_task_id: reservationTaskId,
                        image_model: FALLBACK_KIE_IMAGE_MODEL,
                        fallback_from: imageModel,
                        fallback_reason: normalizeGenerationError(result.error, "GPT Image failed"),
                        fallback_started_at: new Date().toISOString(),
                    },
                }).eq("id", option.id);
                return { data: { status: "processing", url: null, updated: true, waitingForUrl: false } };
            }
        }

        // 4. Update Database if status changed or URL was freshly discovered
        let savedUrl: string | null = null;
        if (shouldUpdate) {
            const updatePayload: ShotOptionUpdate = {
                status: result.status,
            };

            if (result.url && result.status !== "failed") {
                savedUrl = await keepMedia(supabase, {
                    url: result.url,
                    userId: user.id,
                    shotId: option.shot_id,
                    // Two pages can finish the same take at once: one name, one file.
                    name: `${option.id}-${taskId}`,
                    kind: outputType === "video" ? "video" : "image",
                });
                updatePayload.output_url = savedUrl || result.url;
            } else if (result.status === "failed") {
                updatePayload.output_url = null;
                // Optionally log error in parameters
                updatePayload.parameters = {
                    ...(parameters || {}),
                    error: normalizeGenerationError(result.error, "Generation failed"),
                };
            }

            const { error: updateError } = await supabase
                .from("shot_generations")
                .update(updatePayload)
                .eq("id", option.id);
            if (updateError) console.error("Shot take status not saved:", updateError.message);

            // A finished take keeps its generation; a failed one gives it back.
            if (!updateError && reservationTaskId && (result.status === "completed" || result.status === "failed")) {
                await settleReservationForTask(user.id, reservationTaskId, result.status === "completed");
            }

            if (!updateError) {
                const scene = getSceneFromJoin(option.shots);
                if (scene?.scene_id) {
                    const { data: sceneData } = await supabase
                        .from("scenes")
                        .select("project_id")
                        .eq("id", scene.scene_id)
                        .single();

                    if (sceneData?.project_id) {
                        try {
                            revalidatePath(`/dashboard/projects/${sceneData.project_id}/scenes/${scene.scene_id}`, "page");
                            revalidatePath(`/dashboard/gallery`, "page");
                        } catch {
                            // Suppress Next.js "unsupported during render" errors when pollShotStatus is called by a page server component
                        }
                    }
                }
            }
        }

        return {
            data: {
                status: result.status,
                url: savedUrl || result.url,
                updated: shouldUpdate,
                waitingForUrl,
            },
        };

    } catch (err: unknown) {
        if (expired) return giveUp();
        return {
            error: normalizeGenerationError(err instanceof Error ? err.message : undefined, "Polling failed"),
        };
    }
}
