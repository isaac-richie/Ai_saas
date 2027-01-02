// Kie can return a rejected task inside HTTP 200. Only the failure category leaves this module.
function reportTaskFailure(message: string) {
    const host = globalThis as typeof globalThis & { reportKieFailure?: (quota: boolean) => void };
    host.reportKieFailure?.(/credits? insufficient|insufficient credits?|out of credits?|no credits remaining/i.test(message));
}

import { BaseProvider } from "../base.provider";
import { GenerationRequest, GenerationResult } from "../types";
import {
    DEFAULT_KIE_IMAGE_MODEL,
    currentKieModel,
    DEFAULT_KIE_VIDEO_MODEL_I2V,
    DEFAULT_KIE_VIDEO_MODEL_T2V,
    inferKieOutputType,
} from "./kie.models";
import { normalizeGenerationError } from "@/core/utils/ai/error-normalization";
import { supportsNegativePrompt } from "@/core/utils/ai/avoid-clause";
import { missingFromPayload } from "@/core/services/long-form-locks";
import { clampDurationForFamily, getKieVideoModelFamily, getKieVideoModelFamilyByModel } from "@/core/config/kie-video-models";

export class KieProvider extends BaseProvider {
    private baseUrl = "https://api.kie.ai/api/v1";
    private fileUploadUrl = "https://kieai.redpandaai.co/api/file-url-upload";
    private createTaskPath = "/jobs/createTask";
    private getTaskPath = "/jobs/recordInfo";
    private preparedReferenceRequests = new WeakSet<GenerationRequest>();

    private clampDuration(seconds?: number): number {
        if (typeof seconds !== "number" || Number.isNaN(seconds)) return 5;
        return Math.max(5, Math.min(15, Math.floor(seconds)));
    }

    private nearestAllowedDuration(value: number, allowed: number[]): number {
        return allowed.reduce((best, current) => {
            const currentDistance = Math.abs(current - value);
            const bestDistance = Math.abs(best - value);
            return currentDistance < bestDistance ? current : best;
        }, allowed[0]);
    }

    private resolveDurationForModel(seconds: number | undefined, model: string): string | null {
        // Current Fast Track models (Kling 3.0, Seedance 2.5) declare their own ranges.
        const family = getKieVideoModelFamilyByModel(model);
        if (family) return String(clampDurationForFamily(seconds, family));

        const duration = this.clampDuration(seconds);
        const normalizedModel = model.toLowerCase();

        // Kie model families often accept only discrete durations.
        if (normalizedModel.includes("kling/v2-5")) {
            return String(this.nearestAllowedDuration(duration, [5, 10]));
        }

        if (normalizedModel.includes("kling/v2-1")) {
            return "5";
        }

        if (normalizedModel.includes("runway/")) {
            return String(this.nearestAllowedDuration(duration, [5, 10]));
        }

        if (normalizedModel.includes("veo/")) {
            return String(this.nearestAllowedDuration(duration, [5, 8]));
        }

        if (normalizedModel.includes("seedance-2")) {
            return String(Math.max(4, Math.min(15, Math.floor(seconds ?? 5))));
        }

        if (normalizedModel.includes("hailuo/2-3")) {
            // Hailuo 2.3 currently validates against 6s in market API examples.
            return "6";
        }

        return String(duration);
    }

    private resolveModel(request: GenerationRequest): string {
        const explicitModel = request.model?.trim();
        if (explicitModel && /^magi-2\//i.test(explicitModel)) return KieProvider.magiModel(request);
        if (explicitModel) return this.resolveImageVariant(currentKieModel(explicitModel), request);

        const requestedType =
            request.output_type
            || (request.image_prompt ? "video" : undefined)
            || "image";

        // Defaults can come from the environment, so they pass the same retired-slug check.
        if (requestedType !== "video") return this.resolveImageVariant(currentKieModel(DEFAULT_KIE_IMAGE_MODEL), request);
        return currentKieModel(request.image_prompt ? DEFAULT_KIE_VIDEO_MODEL_I2V : DEFAULT_KIE_VIDEO_MODEL_T2V);
    }

    /**
     * GPT Image 1.5 is two Kie models: text-to-image, or image-to-image when references are attached.
     * It only makes 1:1, 3:2 and 2:3, and a video follows its starting image's shape, so any other
     * requested shape (16:9, 9:16, 21:9, 4:5…) goes to Nano Banana Pro, which makes it natively.
     */
    private resolveImageVariant(model: string, request: GenerationRequest): string {
        if (model.startsWith("gpt-image") && !KieProvider.gptImageMakesShape(request.aspect_ratio)) return "nano-banana-pro";
        if (model !== "gpt-image/1.5") return model;
        return request.reference_image_urls?.length ? "gpt-image/1.5-image-to-image" : "gpt-image/1.5-text-to-image";
    }

    /** True when GPT Image can produce the requested shape without cropping (or no shape was asked for). */
    /**
     * Seedance 2.5 takes 1:1, 4:3, 3:4, 16:9, 9:16, 21:9 or adaptive (docs.kie.ai/market/bytedance/seedance-2-5).
     * Any other shape the app offers (4:5) goes to the nearest one it accepts instead of being refused.
     */
    static seedanceAspect(aspect: string): string {
        if (aspect === "adaptive") return aspect;
        return KieProvider.nearestAspect(aspect, ["1:1", "4:3", "3:4", "16:9", "9:16", "21:9"]) ?? "adaptive";
    }

    static readonly KLING_3_ASPECTS = ["16:9", "9:16", "1:1"];

    /** The accepted shape closest to `aspect` (by log ratio), the shape itself when accepted, or null when unreadable. */
    static nearestAspect(aspect: string, accepted: string[]): string | null {
        if (accepted.includes(aspect)) return aspect;
        const match = aspect.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
        if (!match || !Number(match[1]) || !Number(match[2])) return null;
        const target = Math.log(Number(match[1]) / Number(match[2]));
        const ratio = (r: string) => { const [w, h] = r.split(":").map(Number); return Math.log(w / h); };
        return accepted.reduce((best, r) => Math.abs(ratio(r) - target) < Math.abs(ratio(best) - target) ? r : best);
    }

    static gptImageMakesShape(aspect?: string): boolean {
        const match = (aspect || "").match(/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/);
        if (!match) return true;
        const ratio = Number(match[1]) / Number(match[2]);
        return [1, 3 / 2, 2 / 3].some((native) => Math.abs(ratio - native) < 0.01);
    }

    private resolveOutputType(request: GenerationRequest, model: string): "image" | "video" {
        const inferred = inferKieOutputType(model);
        if (request.output_type) return request.output_type;
        if (inferred) return inferred;
        return request.image_prompt ? "video" : "image";
    }

    /** Kie's hard prompt caps (measured 2026-10-15). Budgets upstream stay below these; this is the last guard. */
    static readonly HARD_PROMPT_LIMITS: [RegExp, number][] = [[/ai-avatar/i, 1000], [/kling/i, 2500], [/gpt-image/i, 3000], [/seedance|nano-banana|happywan/i, 20000], [/muse/i, 32000], [/magi-2/i, 15000]];

    /** Never send a prompt the provider would reject for length: trim at the last sentence that fits. */
    static clampPrompt(input: Record<string, unknown>, model: string): Record<string, unknown> {
        const limit = KieProvider.HARD_PROMPT_LIMITS.find(([match]) => match.test(model))?.[1];
        const prompt = typeof input.prompt === "string" ? input.prompt : "";
        if (!limit || prompt.length <= limit) return input;
        const cut = prompt.slice(0, limit);
        const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
        return { ...input, prompt: (end > limit * 0.6 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" "))).trimEnd() };
    }

    static readonly WIDE_ASPECTS = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];

    /** Our words for a sent file ("reference image 2", "reference images 1-2") in the model's own: "Image2", or "@Image2" for Muse. */
    static nameReferences(prompt: string, sign: "" | "@", images: number, videos: number): string {
        return prompt.replace(/@+([\w-]+)/g, "$1").replace(/reference (image|video)s? (\d+)(?:-(\d+))?/gi, (words, kind: string, from: string, to?: string) => {
            const video = kind.toLowerCase() === "video", first = Number(from), last = Number(to ?? from);
            if (first < 1 || last < first || last > (video ? videos : images)) return words;
            return Array.from({ length: last - first + 1 }, (_, i) => `${sign}${video ? "Video" : "Image"}${first + i}`).join(" and ");
        });
    }

    /**
     * Every picture to match, in the order the model counts them. Planned references keep their places;
     * a film's subject pictures follow, each with a line saying who or what it is.
     */
    private static referencePictures(request: GenerationRequest, limit: number) {
        const urls = (request.reference_image_urls ?? []).slice(0, limit);
        const place = (url: string) => {
            if (!urls.includes(url) && urls.length < limit) urls.push(url);
            return urls.indexOf(url) + 1;
        };
        const notes = () => (request.reference_elements ?? []).flatMap(({ description, image_urls }) => {
            const places = image_urls.map(place).filter(Boolean);
            return places.length ? [`${places.map((n) => `Reference image ${n}`).join(" and ")}: ${description.replace(/[.\s]+$/, "")}.`] : [];
        });
        return { urls, place, notes };
    }

    /** docs.kie.ai/market/happywan/video. A first or last frame can't travel with references. */
    private static happyWanInput(request: GenerationRequest): Record<string, unknown> {
        const family = getKieVideoModelFamily("happywan");
        const framed = Boolean(request.image_prompt || request.end_image_prompt);
        const pictures = KieProvider.referencePictures(request, family.maxReferenceImages);
        const notes = framed ? [] : pictures.notes();
        const videos = framed ? [] : (request.reference_video_urls ?? []).slice(0, family.referenceVideos!.max);
        return {
            prompt: KieProvider.nameReferences([...notes, request.prompt].join(" "), "", framed ? 0 : pictures.urls.length, videos.length),
            ...(request.image_prompt ? { first_frame_url: request.image_prompt } : {}),
            ...(request.end_image_prompt ? { last_frame_url: request.end_image_prompt } : {}),
            ...(!framed && pictures.urls.length ? { reference_image_urls: pictures.urls } : {}),
            ...(videos.length ? { reference_video_urls: videos } : {}),
            // The output follows the frame, so nothing is cropped or stretched.
            aspect_ratio: framed ? "adaptive" : KieProvider.nearestAspect(request.aspect_ratio ?? "", KieProvider.WIDE_ASPECTS) ?? "adaptive",
            // Left out, Kie makes 1080P at twice the price.
            resolution: "720P",
            duration: clampDurationForFamily(request.duration_seconds, family),
            audio: request.is_generate_audio ?? true,
        };
    }

    /**
     * docs.kie.ai/market/muse/video-2-0. It refuses unknown fields and has none for a first or last frame:
     * an opening picture is one more reference, and the prompt asks the model to start on it.
     */
    private static museInput(request: GenerationRequest): Record<string, unknown> {
        const family = getKieVideoModelFamily("muse");
        // Room is kept for the opening and closing pictures: losing one of those would change the shot itself.
        const frames = new Set([request.image_prompt, request.end_image_prompt].filter((url) => url && !request.reference_image_urls?.includes(url))).size;
        const planned = { ...request, reference_image_urls: request.reference_image_urls?.slice(0, family.maxReferenceImages - frames) };
        const pictures = KieProvider.referencePictures(planned, family.maxReferenceImages);
        const opening = request.image_prompt ? pictures.place(request.image_prompt) : 0;
        const ending = request.end_image_prompt ? pictures.place(request.end_image_prompt) : 0;
        const notes = pictures.notes();
        const videos = (request.reference_video_urls ?? []).slice(0, family.referenceVideos!.max);
        const prompt = [opening ? `Use reference image ${opening} as the first frame.` : "", ending ? `End on the composition of reference image ${ending}.` : "", ...notes, request.prompt].filter(Boolean).join(" ");
        return {
            prompt: KieProvider.nameReferences(prompt, "@", pictures.urls.length, videos.length),
            ...(pictures.urls.length ? { reference_images: pictures.urls } : {}),
            ...(videos.length ? { reference_videos: videos } : {}),
            ratio: KieProvider.nearestAspect(request.aspect_ratio ?? "", KieProvider.WIDE_ASPECTS) ?? "auto",
            resolution: "720p",
            duration: clampDurationForFamily(request.duration_seconds, family),
        };
    }

    /** MAGI-2 is three Kie models: which one depends on what the shot has. A frame wins, because it can't travel with references. */
    static magiModel(request: GenerationRequest): string {
        if (request.image_prompt) return "magi-2/image-to-video";
        const references = request.reference_image_urls?.length || request.reference_video_urls?.length || request.reference_elements?.some((element) => element.image_urls.length);
        return references ? "magi-2/reference-to-video" : "magi-2/text-to-video";
    }

    /** docs.kie.ai/market/magi-2 (read 2026-12-29): each of the three takes only its own fields. */
    private static magiInput(request: GenerationRequest): Record<string, unknown> {
        const family = getKieVideoModelFamily("magi");
        const kind = KieProvider.magiModel(request);
        const rest = { resolution: "1080p", duration: clampDurationForFamily(request.duration_seconds, family), generate_audio: request.is_generate_audio ?? true };
        const plain = (prompt: string) => prompt.replace(/@+([\w-]+)/g, "$1");
        // The output follows the opening picture, so this one has no shape of its own.
        if (kind === "magi-2/image-to-video") return {
            prompt: plain(request.prompt),
            first_frame_url: request.image_prompt,
            ...(request.end_image_prompt ? { last_frame_url: request.end_image_prompt } : {}),
            ...rest,
        };
        const aspect_ratio = KieProvider.nearestAspect(request.aspect_ratio ?? "", KieProvider.WIDE_ASPECTS) ?? "16:9";
        if (kind === "magi-2/text-to-video") return { prompt: plain(request.prompt), aspect_ratio, ...rest };
        const pictures = KieProvider.referencePictures(request, family.maxReferenceImages);
        const notes = pictures.notes();
        const videos = (request.reference_video_urls ?? []).slice(0, family.referenceVideos!.max);
        return {
            prompt: plain([...notes, request.prompt].join(" ")),
            ...(pictures.urls.length ? { reference_image_urls: pictures.urls } : {}),
            ...(videos.length ? { reference_video_urls: videos } : {}),
            aspect_ratio,
            ...rest,
        };
    }

    private buildMarketInput(request: GenerationRequest, model: string): Record<string, unknown> {
        const input: Record<string, unknown> = {
            prompt: request.prompt,
        };

        const normalizedModel = model.toLowerCase();

        // Kling 4.5 Preview infers aspect ratio from the opening image and always generates audio.
        if (normalizedModel === "kling-4.5-preview/image-to-video") {
            if (!request.image_prompt) throw new Error("Kling 4.5 Preview needs an opening image.");
            return {
                prompt: request.prompt,
                first_frame_url: request.image_prompt,
                ...(request.end_image_prompt ? { last_frame_url: request.end_image_prompt } : {}),
                resolution: request.kling_resolution ?? "1080p",
                duration: Math.max(3, Math.min(45, Math.floor(request.duration_seconds ?? 5))),
            };
        }

        if (normalizedModel === "happywan/video") return KieProvider.happyWanInput(request);
        if (normalizedModel === "muse/video-2-0") return KieProvider.museInput(request);
        if (normalizedModel.startsWith("magi-2/")) return KieProvider.magiInput(request);

        // GPT Image 1.5 has a small schema: unknown fields (seed, negative prompt…) are not sent.
        if (normalizedModel.startsWith("gpt-image/")) {
            const ratio = (request.aspect_ratio || "").toLowerCase();
            const [w, h] = ratio.match(/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/)?.slice(1).map(Number) ?? [0, 0];
            input.aspect_ratio = !w || !h || Math.abs(w / h - 1) < 0.15 ? "1:1" : w > h ? "3:2" : "2:3";
            input.quality = request.quality === "hd" || request.quality === "high" ? "high" : "medium";
            if (normalizedModel.endsWith("image-to-image") && request.reference_image_urls?.length) {
                input.input_urls = request.reference_image_urls.slice(0, 8);
            }
            return input;
        }

        // Lip-sync avatars take exactly a face image, the driving audio and an acting prompt.
        if (normalizedModel.includes("ai-avatar") || normalizedModel.includes("infinitalk")) {
            if (request.image_prompt) input.image_url = request.image_prompt;
            if (request.audio_url) input.audio_url = request.audio_url;
            input.prompt = request.prompt.slice(0, 1000);
            // InfiniteTalk makes 480p unless asked; the avatar's size is fixed by its model.
            if (normalizedModel.includes("infinitalk")) input.resolution = "720p";
            return input;
        }

        // Kling 3.0, Seedance and the avatar have no such field; their avoid list is already in the prompt.
        if (request.negative_prompt && supportsNegativePrompt(model)) input.negative_prompt = request.negative_prompt;
        if (request.aspect_ratio) {
            if (normalizedModel.includes("seedance-2-5")) input.aspect_ratio = KieProvider.seedanceAspect(request.aspect_ratio);
            else if (normalizedModel.includes("kling-3.0")) {
                // Kling 3.0 takes 16:9, 9:16 or 1:1 (docs.kie.ai/market/kling/kling-3-0). With a first frame the
                // output follows the frame, so an unsupported shape is left out rather than forced.
                const shape = KieProvider.nearestAspect(request.aspect_ratio, KieProvider.KLING_3_ASPECTS);
                if (shape === request.aspect_ratio || !request.image_prompt) input.aspect_ratio = shape ?? "16:9";
            } else input.aspect_ratio = request.aspect_ratio;
        }
        if (request.quality) input.quality = request.quality;
        if (typeof request.seed === "number") input.seed = request.seed;
        if (typeof request.steps === "number") input.steps = request.steps;
        if (typeof request.cfg_scale === "number") input.cfg_scale = request.cfg_scale;

        if (request.image_prompt) {
            // End frames are only sent alongside a start frame: Kling 3.0 reads
            // image_urls as [first, last]; Seedance 2 takes last_frame_url.
            const endFrame = request.end_image_prompt || undefined;
            if (normalizedModel.includes("seedance-2")) {
                input.first_frame_url = request.image_prompt;
                if (endFrame) input.last_frame_url = endFrame;
                // Seedance 2.5 frame tasks only accept an adaptive ratio (it follows the image).
                if (normalizedModel.includes("seedance-2-5")) input.aspect_ratio = "adaptive";
            } else if (normalizedModel.includes("kling-3.0")) {
                input.image_urls = endFrame ? [request.image_prompt, endFrame] : [request.image_prompt];
            } else {
                input.image_url = request.image_prompt;
            }
        }

        // Image models (Nano Banana) take reference images as image_input, keeping the
        // character, product and location consistent with the creator's references.
        if (normalizedModel.includes("nano-banana") && request.reference_image_urls?.length) {
            input.image_input = request.reference_image_urls.slice(0, 8);
        }

        // Seedance's multimodal reference mode is mutually exclusive with first/last
        // frames, so references are only sent when no frame image is present.
        if (normalizedModel.includes("seedance-2") && !request.image_prompt && request.reference_image_urls?.length) {
            // Documented maximums: 30 on Seedance 2.5, 9 on Seedance 2. Required (locked) sets are never
            // cut: the final payload check fails the request instead.
            input.reference_image_urls = request.reference_image_urls.slice(0, /seedance-2-5/.test(normalizedModel) ? 30 : 9);
        }
        // Seedance 2.5 watches reference videos; like reference images they never ride with a first frame.
        if (/seedance-2-5/.test(normalizedModel) && !request.image_prompt && request.reference_video_urls?.length) {
            input.reference_video_urls = request.reference_video_urls.slice(0, 10);
        }

        if (model.toLowerCase().includes("kling-3.0")) {
            // Keep Kling 3.0 on its existing Pro mode.
            if (normalizedModel === "kling-3.0/video") {
                input.mode = "pro";
                input.multi_shots = false;
            }
            // Kling 3.0 expects `sound` instead of `is_generate_audio`.
            input.sound = request.is_generate_audio ?? true;
            const elements = request.reference_elements?.filter(element => element.image_urls.length >= 2 && element.image_urls.length <= 4).slice(0, 3) || [];
            // Studio tags (@image1, @audio1, etc.) are textual labels, not
            // Kling bindings. Only retain @ syntax for elements actually sent.
            const boundNames = new Set(elements.map(element => element.name));
            const prompt = request.prompt.replace(/@+([\w-]+)/g, (_tag, name: string) =>
                boundNames.has(name) ? `@${name}` : name);
            input.prompt = prompt;
            if (elements.length) {
                input.kling_elements = elements.map(({ name, description, image_urls }) => ({
                    name,
                    description,
                    element_input_urls: image_urls,
                }));
                const missingTags = elements.filter(element => !prompt.match(/@[\w-]+/g)?.includes(`@${element.name}`));
                input.prompt = `${prompt} ${missingTags.map(element => `@${element.name}`).join(" ")}`.trim();
            }
        }

        if (
            request.output_type === "video"
            || model.toLowerCase().includes("video")
            || model.toLowerCase().includes("veo")
            || model.toLowerCase().includes("kling")
            || model.toLowerCase().includes("runway")
        ) {
            const resolvedDuration = this.resolveDurationForModel(request.duration_seconds, model);
            if (resolvedDuration) {
                input.duration = model.toLowerCase().includes("seedance-2") ? Number(resolvedDuration) : resolvedDuration;
            }

            // Always enable audio for Seedance or if explicitly requested for any video model
            const isSeedance = model.toLowerCase().includes("seedance");
            if (isSeedance && request.is_generate_audio === false) {
                input.generate_audio = false;
            } else if (isSeedance || request.is_generate_audio === true) {
                input.is_generate_audio = true;
                if (isSeedance) {
                    // Seedance docs use `generate_audio`.
                    input.generate_audio = true;
                }
            }
        }

        return input;
    }

    /** Long Form locks: refuse to submit unless every required image sits at its field in the final payload. */
    private assertRequiredInputs(request: GenerationRequest, model: string) {
        if (!request.required_inputs?.length) return;
        const missing = missingFromPayload(this.buildMarketInput(request, model), request.required_inputs);
        if (missing.length) {
            throw new Error(`Locked references could not all be placed in the ${model} request (${missing.length} missing). Nothing was submitted.`);
        }
    }

    /**
     * Kling 3 element references must be hosted by Kie's temporary file
     * service. Supplying our own storage URL can appear valid but be ignored or
     * rejected by the renderer. This preparation does not create a video task.
     */
    async prepareRequest(request: GenerationRequest): Promise<GenerationRequest> {
        if (this.preparedReferenceRequests.has(request)) return request;
        const model = this.resolveModel(request);
        this.assertRequiredInputs(request, model);
        let hosted = new Set<string>();
        if (request.image_prompt || request.end_image_prompt || request.reference_image_urls?.length || request.reference_elements?.length) {
            const { prepareReferenceImages } = await import("@/core/services/reference-resize");
            const fitted = await prepareReferenceImages(request, request.model ?? model, this.config.apiKey);
            request = fitted.request;
            hosted = fitted.hosted;
        }
        if (!model.toLowerCase().includes("kling-3.0") || !request.reference_elements?.length) {
            this.assertRequiredInputs(request, model);
            this.preparedReferenceRequests.add(request);
            return request;
        }
        const sourceUrls = [...new Set(request.reference_elements.flatMap(element => element.image_urls))];
        const uploaded = new Map<string, string>();

        for (const [index, sourceUrl] of sourceUrls.entries()) {
            if (hosted.has(sourceUrl)) continue;
            const extension = /\.(jpe?g|png)(?:\?|$)/i.exec(sourceUrl)?.[1]?.toLowerCase();
            if (!extension) throw new Error("Reference preparation failed. Kling multi-image references must be JPG or PNG files under 10 MB.");
            let response: Response;
            try {
                response = await fetch(this.fileUploadUrl, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${this.config.apiKey}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ fileUrl: sourceUrl, uploadPath: "visio-reference-cache", fileName: `visio-${Date.now()}-${index}.${extension}` }),
                    signal: AbortSignal.timeout(35_000),
                });
            } catch {
                throw new Error("Reference preparation could not reach the render provider. Your video was not submitted; retry shortly.");
            }
            const payload = await response.json().catch(() => null) as { success?: boolean; data?: { downloadUrl?: string; fileUrl?: string } } | null;
            const hostedUrl = payload?.data?.downloadUrl || payload?.data?.fileUrl;
            if (!response.ok || !payload?.success || !hostedUrl) throw new Error("Reference preparation failed. Use publicly accessible JPG or PNG images under 10 MB, then retry; no video was submitted.");
            uploaded.set(sourceUrl, hostedUrl);
        }

        const prepared = {
            ...request,
            image_prompt: request.image_prompt ? uploaded.get(request.image_prompt) || request.image_prompt : undefined,
            end_image_prompt: request.end_image_prompt ? uploaded.get(request.end_image_prompt) || request.end_image_prompt : undefined,
            reference_elements: request.reference_elements.map(element => ({ ...element, image_urls: element.image_urls.map(url => uploaded.get(url) || url) })),
            // Required inputs follow their images to the provider-hosted copies.
            required_inputs: request.required_inputs?.map(required => ({ ...required, url: uploaded.get(required.url) || required.url })),
        };
        this.assertRequiredInputs(prepared, model);
        // The same in-memory request is passed to generate after quota is
        // approved. Identity tracking avoids a second transient upload without
        // assuming anything about Kie's download URL hostname.
        this.preparedReferenceRequests.add(prepared);
        return prepared;
    }

    private extractMediaCandidates(payload: unknown): Array<{ url: string; key: string }> {
        const seen = new Set<unknown>();
        const queue: Array<{ value: unknown; key: string }> = [{ value: payload, key: "root" }];
        const results: Array<{ url: string; key: string }> = [];

        while (queue.length > 0) {
            const current = queue.shift();
            if (!current?.value || seen.has(current.value)) continue;
            seen.add(current.value);

            if (typeof current.value === "string" && /^https?:\/\//i.test(current.value)) {
                results.push({ url: current.value, key: current.key });
                continue;
            }

            if (Array.isArray(current.value)) {
                current.value.forEach((item, index) => queue.push({ value: item, key: `${current.key}[${index}]` }));
                continue;
            }

            if (typeof current.value === "object") {
                const obj = current.value as Record<string, unknown>;
                Object.entries(obj).forEach(([key, value]) => queue.push({ value, key: `${current.key}.${key}` }));
            }
        }

        return results;
    }

    private parseJsonIfString(value: unknown): unknown {
        if (typeof value !== "string") return value;
        const trimmed = value.trim();
        if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
        try {
            return JSON.parse(trimmed);
        } catch {
            return value;
        }
    }

    private isVideoUrl(url: string): boolean {
        return /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url);
    }

    private isImageLikeUrl(url: string): boolean {
        return /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);
    }

    private chooseBestMediaUrl(candidates: Array<{ url: string; key: string }>, preferred: "video" | "image"): string | undefined {
        if (!candidates.length) return undefined;

        const nonPosterCandidates = candidates.filter((item) => !/thumbnail|poster|cover|preview|frame/i.test(item.key));
        const effective = nonPosterCandidates.length ? nonPosterCandidates : candidates;

        if (preferred === "video") {
            const byExt = effective.find((item) => this.isVideoUrl(item.url));
            if (byExt) return byExt.url;

            const byKey = effective.find((item) => /video|playback|download|media|file|output/i.test(item.key));
            if (byKey) return byKey.url;
        } else {
            const byExt = effective.find((item) => this.isImageLikeUrl(item.url));
            if (byExt) return byExt.url;

            const byKey = effective.find((item) => /image|thumbnail|preview|poster|cover|output/i.test(item.key));
            if (byKey) return byKey.url;
        }

        return effective[0]?.url;
    }

    private normalizeTaskIdCandidates(taskId?: string | null): string[] {
        if (!taskId) return [];
        const trimmed = taskId.trim();
        if (!trimmed) return [];
        const candidates = new Set<string>([trimmed]);
        if (!trimmed.startsWith("task_")) {
            candidates.add(`task_${trimmed}`);
        }
        if (trimmed.startsWith("task_")) {
            candidates.add(trimmed.replace(/^task_/, ""));
        }
        return Array.from(candidates);
    }

    private extractTaskId(data: Record<string, unknown>): { taskId: string | undefined; source: string } {
        const candidates: Array<{ value: unknown; source: string }> = [
            { value: data?.data && (data.data as Record<string, unknown>)?.taskId, source: "data.taskId" },
            { value: data?.data && (data.data as Record<string, unknown>)?.task_id, source: "data.task_id" },
            { value: data?.data && (data.data as Record<string, unknown>)?.id, source: "data.id" },
            { value: data?.taskId, source: "taskId" },
            { value: data?.task_id, source: "task_id" },
            { value: data?.id, source: "id" },
        ];

        for (const item of candidates) {
            if (typeof item.value === "string" && item.value.trim()) {
                return { taskId: item.value.trim(), source: item.source };
            }
        }

        return { taskId: undefined, source: "none" };
    }

    private async fetchRecordInfo(taskId: string): Promise<Response> {
        return fetch(`${this.baseUrl}${this.getTaskPath}?taskId=${encodeURIComponent(taskId)}`, {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${this.config.apiKey}`
            },
            signal: AbortSignal.timeout(15_000),
        });
    }

    private isTransientRecordInfoMessage(message: string): boolean {
        const normalized = message.toLowerCase();
        return (
            normalized.includes("recordinfo is null")
            || normalized.includes("record info is null")
            || normalized.includes("record not found")
            || normalized.includes("task not found")
            || normalized.includes("not ready")
            || normalized.includes("still processing")
        );
    }

    async generate(request: GenerationRequest): Promise<GenerationResult> {
        try {
            const model = this.resolveModel(request);
            const outputType = this.resolveOutputType(request, model);

            // Diagnostic logging for model availability issues
            if (process.env.NODE_ENV !== "production") {
                console.log(`[Kie.ai] Target Model: ${model} (${outputType})`);
            }

            const normalizedModel = model.toLowerCase();
            const looksImageToVideoModel =
                normalizedModel.includes("image-to-video")
                || normalizedModel.includes("_image")
                || normalizedModel.endsWith("-image");

            if (outputType === "video" && looksImageToVideoModel && !request.image_prompt) {
                return {
                    content_type: "video",
                    status: "failed",
                    error: "Selected Kie model requires image_url. Add a reference image or choose a text-to-video model.",
                };
            }

            const preparedRequest = await this.prepareRequest(request);
            const body: Record<string, unknown> = {
                model,
                input: KieProvider.clampPrompt(this.buildMarketInput(preparedRequest, model), model),
            };

            // Last check on the exact payload about to be sent: a locked image that is absent or
            // substituted means no task is created.
            if (preparedRequest.required_inputs?.length) {
                const missing = missingFromPayload(body.input as Record<string, unknown>, preparedRequest.required_inputs);
                if (missing.length) {
                    return { content_type: "video", status: "failed", error: `Locked references could not all be placed in the ${model} request (${missing.length} missing). Nothing was submitted.` };
                }
            }

            const callbackUrl = request.callback_url || process.env.KIE_AI_CALLBACK_URL;
            if (callbackUrl) {
                body.callBackUrl = callbackUrl;
            }

            const res = await fetch(`${this.baseUrl}${this.createTaskPath}`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.config.apiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(30_000),
            });

            if (!res.ok) {
                const errText = await res.text();
                let errorData: Record<string, unknown> = {};
                try {
                    errorData = JSON.parse(errText);
                } catch { }

                if (process.env.NODE_ENV !== "production") {
                    console.error("Kie.ai API Error Response:", errText);
                }
                const message = (errorData as { msg?: string; message?: string }).msg
                    || (errorData as { msg?: string; message?: string }).message
                    || `Kie.ai API error: ${res.status} ${res.statusText}`;
                throw new Error(message);
            }

            const data = await res.json();
            const { taskId, source: taskIdSource } = this.extractTaskId(data as Record<string, unknown>);

            // Check if API returned a logical error within a 200 OK wrapper
            if (data.code !== 200 && data.code !== 0 && !taskId && data.msg) {
                reportTaskFailure(String(data.msg));
                throw new Error(data.msg);
            }

            return {
                id: taskId || `kie-${Date.now()}`,
                content_type: outputType,
                status: "processing",
                provider_check_id: taskId,
                debug: {
                    model,
                    outputType,
                    hasImagePrompt: Boolean(request.image_prompt),
                    taskIdSource,
                },
            };

        } catch (error: unknown) {
            if (process.env.NODE_ENV !== "production") {
                console.error("Kie.ai Provider Exception:", error);
            }
            const message = error instanceof Error ? error.message : "Kie.ai request failed";
            const normalized = normalizeGenerationError(message, "Kie.ai request failed");
            return {
                content_type: request.output_type || "image",
                status: "failed",
                // Name the model when Kie rejects it, so a report says exactly which one.
                error: /model.*not available/i.test(normalized) ? normalized.replace("Selected model", `The model "${this.resolveModel(request)}"`) : normalized,
                debug: {
                    stage: "generate",
                    rawError: message,
                },
            };
        }
    }

    async ping(): Promise<{ ok: boolean; message?: string }> {
        try {
            const res = await this.fetchRecordInfo("ping-test");
            if (res.status === 401) return { ok: false, message: "Invalid API Key" };
            return { ok: true };
        } catch (error: unknown) {
            return { ok: false, message: error instanceof Error ? error.message : "Ping failed" };
        }
    }

    async checkStatus(taskId: string): Promise<GenerationResult> {
        try {
            const taskIdCandidates = this.normalizeTaskIdCandidates(taskId);
            if (!taskIdCandidates.length) {
                return { content_type: "video", status: "failed", error: "Missing task id for polling" };
            }

            let lastTransportError: string | null = null;
            let lastProcessingDebug: Record<string, unknown> | undefined;

            for (const pollId of taskIdCandidates) {
                let res: Response;
                try {
                    res = await this.fetchRecordInfo(pollId);
                } catch (error: unknown) {
                    const firstError = error instanceof Error ? error.message : "Network error while polling";
                    lastTransportError = firstError;
                    try {
                        res = await this.fetchRecordInfo(pollId);
                    } catch (retryError: unknown) {
                        lastTransportError = retryError instanceof Error ? retryError.message : firstError;
                        continue;
                    }
                }

                if (!res.ok) {
                    lastTransportError = `API HTTP Error: ${res.status}`;
                    continue;
                }

                const data = await res.json();

                if (data.code !== 200 && data.code !== 0) {
                    const message = String(data.msg || data.message || "Unknown Kie error");
                    if (this.isTransientRecordInfoMessage(message)) {
                        lastProcessingDebug = {
                            polledTaskId: pollId,
                            originalTaskId: taskId,
                            stateRaw: "recordInfo_pending",
                            normalizedState: "processing",
                            candidateCount: 0,
                            selectedUrl: null,
                            transientMessage: message,
                        };
                        continue;
                    }
                    return {
                        content_type: "video",
                        status: "failed",
                        error: normalizeGenerationError(message, "Generation failed"),
                        debug: {
                            polledTaskId: pollId,
                            originalTaskId: taskId,
                            rawError: message,
                        },
                    };
                }

                const taskData = data?.data || data?.result || data || {};
                const stateRaw = taskData?.state || taskData?.status || data?.status || "processing";
                const state = String(stateRaw).toLowerCase().replace(/[\s_-]+/g, "");
                const modelFromTask = String(taskData?.model || "");
                const inferredOutputType = inferKieOutputType(modelFromTask) || "video";
                const taskResultJson = this.parseJsonIfString(taskData?.resultJson ?? taskData?.result_json);
                const rootResultJson = this.parseJsonIfString(data?.resultJson ?? data?.result_json);

                const taskCandidates = this.extractMediaCandidates(taskData);
                const rootCandidates = this.extractMediaCandidates(data);
                const taskResultCandidates = this.extractMediaCandidates(taskResultJson);
                const rootResultCandidates = this.extractMediaCandidates(rootResultJson);

                // `param` echoes our own request (callback address, input images), never a result. Reading
                // it made a task that was still generating look finished, and its units were spent early.
                const allCandidates = [
                    ...taskCandidates,
                    ...rootCandidates,
                    ...taskResultCandidates,
                    ...rootResultCandidates,
                ];
                const mediaUrl = this.chooseBestMediaUrl(allCandidates, inferredOutputType);
                const outputType =
                    inferKieOutputType(modelFromTask)
                    || (mediaUrl && this.isVideoUrl(mediaUrl) ? "video" : "image");

                const isSuccessState =
                    state.includes("success")
                    || state.includes("succeed")
                    || state.includes("complete")
                    || state.includes("finish")
                    || state.includes("done");
                const isFailedState =
                    state.includes("fail")
                    || state.includes("error")
                    || state.includes("cancel")
                    || state.includes("reject")
                    || state.includes("timeout");

                const debugPayload = {
                    polledTaskId: pollId,
                    originalTaskId: taskId,
                    stateRaw,
                    normalizedState: state,
                    model: modelFromTask || null,
                    candidateCount: allCandidates.length,
                    taskResultCandidateCount: taskResultCandidates.length,
                    rootResultCandidateCount: rootResultCandidates.length,
                    hasTaskResultJson: Boolean(taskData?.resultJson || taskData?.result_json),
                    hasRootResultJson: Boolean(data?.resultJson || data?.result_json),
                    selectedUrl: mediaUrl || null,
                };

                if (isSuccessState || (mediaUrl && !isFailedState)) {
                    return {
                        id: pollId,
                        content_type: outputType,
                        status: "completed",
                        url: mediaUrl,
                        provider_check_id: pollId,
                        debug: debugPayload,
                    };
                }

                if (isFailedState) {
                    reportTaskFailure(String(taskData?.failMsg || taskData?.error || data?.msg || ""));
                    return {
                        id: pollId,
                        content_type: outputType,
                        status: "failed",
                        error: normalizeGenerationError(
                            String(taskData?.failMsg || taskData?.error || data?.msg || ""),
                            "Generation failed"
                        ),
                        provider_check_id: pollId,
                        debug: debugPayload,
                    };
                }

                lastProcessingDebug = debugPayload;
            }

            if (lastTransportError && !lastProcessingDebug) {
                return {
                    content_type: "video",
                    status: "failed",
                    transient: true,
                    error: normalizeGenerationError(lastTransportError, "Generation failed"),
                    debug: {
                        originalTaskId: taskId,
                        attemptedTaskIds: taskIdCandidates,
                    },
                };
            }

            return {
                id: taskId,
                content_type: "video",
                status: "processing",
                provider_check_id: taskId,
                debug: {
                    ...(lastProcessingDebug || {}),
                    attemptedTaskIds: taskIdCandidates,
                },
            };

        } catch (error: unknown) {
            if (process.env.NODE_ENV !== "production") {
                console.error("Kie.ai Status Check Exception:", error);
            }
            const message = error instanceof Error ? error.message : "Kie.ai status check failed";
            return {
                content_type: "video",
                status: "failed",
                transient: true,
                error: normalizeGenerationError(message, "Kie.ai status check failed"),
                debug: {
                    stage: "checkStatus",
                    rawError: message,
                },
            };
        }
    }
}
