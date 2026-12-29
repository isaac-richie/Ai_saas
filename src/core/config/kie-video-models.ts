/**
 * The one list of video models every section picks from, with what each can take. Limits are from
 * docs.kie.ai/market (HappyWan, Muse and MAGI-2 read 2026-12-28/29, not yet proven with a paid render).
 */
export type KieVideoModelFamilyId = "kling" | "seedance" | "happywan" | "muse" | "magi";
/** What a creator picks: a model, or "auto" to let the app choose for each shot. */
export type VideoModelChoice = "auto" | KieVideoModelFamilyId;

export type KieVideoModelFamily = {
  id: KieVideoModelFamilyId;
  label: string;
  /** What it is best for, in a few words. */
  bestFor: string;
  t2vModel: string;
  i2vModel: string;
  /** Shown only where the app sets it itself. */
  resolution?: string;
  /** Clip length range Kie accepts for this model, in whole seconds. */
  minSeconds: number;
  maxSeconds: number;
  /** Whether a picture is guaranteed to be the first frame. Without it the prompt asks for it, and it can drift a little. */
  exactFrame: boolean;
  /** Reference pictures sent as pictures. 0: the model only reads their description. */
  maxReferenceImages: number;
  /** Reference videos the model can watch, or null. */
  referenceVideos: { max: number; minSeconds: number; maxSeconds: number; totalSeconds: number } | null;
};

export const KIE_VIDEO_MODEL_FAMILIES: KieVideoModelFamily[] = [
  {
    id: "kling",
    label: "Kling 3.0 Pro",
    bestFor: "Realistic short shots",
    t2vModel: "kling-3.0/video",
    i2vModel: "kling-3.0/video",
    resolution: "1080p",
    // docs.kie.ai/market/kling/kling-3-0: duration "3" to "15".
    minSeconds: 3,
    maxSeconds: 15,
    exactFrame: true,
    maxReferenceImages: 0,
    referenceVideos: null,
  },
  {
    id: "seedance",
    label: "Seedance 2.5",
    bestFor: "Stylised, cinematic motion",
    t2vModel: "bytedance/seedance-2-5",
    i2vModel: "bytedance/seedance-2-5",
    // docs.kie.ai/market/bytedance/seedance-2-5: duration 4 to 30.
    minSeconds: 4,
    maxSeconds: 30,
    exactFrame: true,
    maxReferenceImages: 9,
    referenceVideos: { max: 10, minSeconds: 2, maxSeconds: 30, totalSeconds: 30 },
  },
  {
    id: "happywan",
    label: "HappyWan",
    bestFor: "Long takes in one go",
    t2vModel: "happywan/video",
    i2vModel: "happywan/video",
    resolution: "720p",
    // docs.kie.ai/market/happywan/video: 2 to 45; the app's shortest clip is 3.
    minSeconds: 3,
    maxSeconds: 45,
    exactFrame: true,
    // Kie takes 50; more than 20 is never useful here and keeps requests small.
    maxReferenceImages: 20,
    // Kie also caps reference video plus output at 90 s, which 45 + 45 can't pass.
    referenceVideos: { max: 10, minSeconds: 2, maxSeconds: 45, totalSeconds: 45 },
  },
  {
    id: "muse",
    label: "Muse 2.0",
    bestFor: "The same characters in every shot",
    t2vModel: "muse/video-2-0",
    i2vModel: "muse/video-2-0",
    resolution: "720p",
    // docs.kie.ai/market/muse/video-2-0: 4 to 30, sound always on, pictures are references only.
    minSeconds: 4,
    maxSeconds: 30,
    exactFrame: false,
    maxReferenceImages: 20,
    referenceVideos: { max: 5, minSeconds: 2, maxSeconds: 30, totalSeconds: 30 },
  },
  {
    id: "magi",
    label: "MAGI-2",
    bestFor: "Cinematic scenes with matching sound",
    // One name here; the provider sends it to magi-2/text-, image- or reference-to-video by what the shot has.
    t2vModel: "magi-2/video",
    i2vModel: "magi-2/video",
    resolution: "1080p",
    // docs.kie.ai/market/magi-2: 4 to 30, 1080p only.
    minSeconds: 4,
    maxSeconds: 30,
    exactFrame: true,
    maxReferenceImages: 10,
    referenceVideos: { max: 5, minSeconds: 2, maxSeconds: 30, totalSeconds: 30 },
  },
];

/**
 * The models creators can use, as a comma list in NEXT_PUBLIC_VIDEO_MODELS ("kling,seedance,happywan").
 * Unset, the live site keeps to the two proven ones and everywhere else has them all. Kling is always
 * on: it is what the app falls back to.
 */
export function enabledVideoModels(
  list: string | undefined = process.env.NEXT_PUBLIC_VIDEO_MODELS,
  production = process.env.NODE_ENV === "production",
): KieVideoModelFamily[] {
  const ids = list?.trim() ? list.toLowerCase().split(",").map((id) => id.trim()) : production ? ["kling", "seedance"] : null;
  return KIE_VIDEO_MODEL_FAMILIES.filter((family) => family.id === "kling" || !ids || ids.includes(family.id));
}

/** Why a request naming this model can't run, or null. Checked on the server before anything is charged. */
export function videoModelOffMessage(model?: string | null, enabled = enabledVideoModels()): string | null {
  const family = getKieVideoModelFamilyByModel(model);
  return !family || enabled.includes(family) ? null : `${family.label} isn't available right now. Choose Auto or another model; nothing was charged.`;
}

export function isVideoModelChoice(value: unknown): value is VideoModelChoice {
  return value === "auto" || KIE_VIDEO_MODEL_FAMILIES.some((family) => family.id === value);
}

/** What a shot needs from its model. */
export type ShotNeeds = {
  seconds: number;
  /** A picture that must be the exact first or last frame. */
  exactFrame?: boolean;
  /** Pictures of people, products or places the shot should match. */
  referenceImages?: number;
  referenceVideos?: number;
};

/** What a creator should know before picking a model for this shot, or null. Every model can be picked for every shot. */
export function modelNote(family: KieVideoModelFamily, needs: Pick<ShotNeeds, "exactFrame">): string | null {
  return needs.exactFrame && !family.exactFrame ? "Opens on your picture, but small details can shift" : null;
}

/** Auto never risks an exact picture on a model that can't promise it; a creator may. */
const keepsFrame = (family: KieVideoModelFamily, needs: Pick<ShotNeeds, "exactFrame">) => !needs.exactFrame || family.exactFrame;

const suits = (family: KieVideoModelFamily, needs: ShotNeeds) =>
  keepsFrame(family, needs)
  && needs.seconds >= family.minSeconds && needs.seconds <= family.maxSeconds
  && (needs.exactFrame || ((needs.referenceImages ?? 0) <= family.maxReferenceImages
    && (needs.referenceVideos ?? 0) <= (family.referenceVideos?.max ?? 0)));

/** Auto: the first model in a fixed order that can do the whole job, so the same shot always gets the same one. */
export function chooseVideoModel(needs: ShotNeeds, enabled = enabledVideoModels()): { family: KieVideoModelFamily; why: string } {
  const matching = !needs.exactFrame && Boolean(needs.referenceImages || needs.referenceVideos);
  const order: KieVideoModelFamilyId[] = matching ? ["muse", "seedance", "happywan", "magi"] : ["kling", "happywan", "seedance", "magi", "muse"];
  const able = order.flatMap((id) => enabled.filter((family) => family.id === id));
  const family = able.find((item) => suits(item, needs))
    // Nothing fits exactly (too short or too long): the closest length among those that can do the job.
    ?? able.filter((item) => keepsFrame(item, needs)).sort((a, b) =>
      Math.abs(clampDurationForFamily(needs.seconds, a) - needs.seconds) - Math.abs(clampDurationForFamily(needs.seconds, b) - needs.seconds))[0]
    ?? KIE_VIDEO_MODEL_FAMILIES[0];
  const why = matching && family.maxReferenceImages ? "it can match your references" : needs.seconds > 15 ? "it can hold a long take" : "steady and realistic for short shots";
  return { family, why };
}

/** The model a choice comes to for one shot. A model that is off becomes Auto's pick. */
export function modelForChoice(choice: VideoModelChoice | string | null | undefined, needs: ShotNeeds, enabled = enabledVideoModels()): KieVideoModelFamily {
  const picked = enabled.find((family) => family.id === choice);
  return picked ?? chooseVideoModel(needs, enabled).family;
}

/** Lip-sync route: a face image plus the real audio drive the mouth (verified on Kie: image_url + audio_url + prompt). */
export const LIP_SYNC_MODEL = "kling/ai-avatar-pro";

export const DEFAULT_KIE_VIDEO_MODEL_FAMILY: KieVideoModelFamilyId = "kling";

export function getKieVideoModelFamily(id?: string | null): KieVideoModelFamily {
  return KIE_VIDEO_MODEL_FAMILIES.find((family) => family.id === id) || KIE_VIDEO_MODEL_FAMILIES[0];
}

export function resolveKieVideoModelByFamily(input: {
  familyId?: string | null;
  useImageToVideo?: boolean;
}) {
  const family = getKieVideoModelFamily(input.familyId);
  return input.useImageToVideo ? family.i2vModel : family.t2vModel;
}

/** Longest clip any model can make, on or off: the limits saved work is checked against. */
export const MAX_FAST_TRACK_SECONDS = Math.max(...KIE_VIDEO_MODEL_FAMILIES.map((family) => family.maxSeconds));
export const MIN_FAST_TRACK_SECONDS = Math.min(...KIE_VIDEO_MODEL_FAMILIES.map((family) => family.minSeconds));

/** Longest clip a creator can ask for today. */
export const maxVideoSeconds = (enabled = enabledVideoModels()) => Math.max(...enabled.map((family) => family.maxSeconds));

/** Finds the family for a Kie model id such as "kling-3.0/video". */
export function getKieVideoModelFamilyByModel(model?: string | null): KieVideoModelFamily | null {
  const normalized = model?.trim().toLowerCase();
  if (!normalized) return null;
  if (/^magi-2\/(text|image|reference)-to-video$/.test(normalized)) return getKieVideoModelFamily("magi");
  return KIE_VIDEO_MODEL_FAMILIES.find((family) => family.t2vModel === normalized || family.i2vModel === normalized) ?? null;
}

/** Snaps a requested length into the range the family accepts. */
export function clampDurationForFamily(seconds: number | null | undefined, family: KieVideoModelFamily): number {
  const whole = typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds) : 5;
  return Math.max(family.minSeconds, Math.min(family.maxSeconds, whole));
}

/** Seconds of video covered by one Fast Track allowance unit. */
export const FAST_TRACK_SECONDS_PER_UNIT = 10;

/** Fast Track charges one unit per 10 seconds started: 1–10 s is 1, 11–20 s is 2, 21–30 s is 3. */
export function fastTrackUnitsForDuration(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / FAST_TRACK_SECONDS_PER_UNIT));
}
