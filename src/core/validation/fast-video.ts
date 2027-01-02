import { pictureLink } from "@/core/services/private-pictures"
import { z } from "zod"
import { FAST_VIDEO_ASPECT_RATIOS, FAST_VIDEO_VARIATIONS } from "@/core/config/fast-video-presets"
import { MAX_FAST_TRACK_SECONDS, MIN_FAST_TRACK_SECONDS } from "@/core/config/kie-video-models"
import { mediaReferencesSchema } from "./media-reference"
import { shotFramesSchema } from "./shot-frames"
import { campaignReferencesSchema } from "./campaign-references"

export const fastVideoRequestSchema = z.object({
  request_type: z.literal("fast_video"),
  project_id: z.string().min(1).optional().nullable(),
  scene_id: z.string().min(1).optional().nullable(),
  shot_id: z.string().min(1).optional().nullable(),
  prompt_inputs: z.object({
    // Generous intake: the server fits prompt + references to the model budget (1100) itself.
    text_subject: z.string().min(3, "Describe your idea in at least 3 characters.").max(50000, "That's very long. Keep it under 50,000 characters; we condense it to fit the video model."),
    style_preset_id: z.string().optional().nullable(),
    motion_preset_id: z.string().optional().nullable(),
    /** A setup from the lighting library; unknown ids are ignored, never sent as words. */
    lighting_preset_id: z.string().max(64).optional().nullable(),
    aspect_ratio: z.enum(FAST_VIDEO_ASPECT_RATIOS),
    /** A web link, or the address of one of the creator's own private pictures. */
    reference_image: z.union([z.string().url(), pictureLink]).optional().nullable(),
    /** The frame a shot should end on; only sent beside an opening frame. */
    end_reference_image: z.string().url().optional().nullable(),
    reference_elements: z.array(z.object({
      name: z.string().regex(/^reference_set_[1-3]$/),
      description: z.string().min(1).max(500),
      image_urls: z.array(z.string().url()).min(2).max(4),
    })).max(3).optional(),
    media_references: mediaReferencesSchema.optional(),
    // Temporal Start / End Frame controls, separate from media references.
    shot_frames: shotFramesSchema.optional().nullable(),
    // Optional Campaign Director character / product references.
    campaign_references: campaignReferencesSchema.optional().nullable(),
    /**
     * Long Form image locks, already planned: Seedance reference images and the list of images that must
     * appear in the final payload at named fields. Kling elements travel in `reference_elements`.
     */
    locked_inputs: z.object({
      reference_image_urls: z.array(z.string().url()).max(30).optional(),
      /** Long Form video references: the pinned clips, each also listed in `required`. */
      reference_video_urls: z.array(z.string().url()).max(10).optional(),
      required: z.array(z.object({ field: z.string().max(80), url: z.string().url(), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() })).min(1).max(64),
    }).optional().nullable(),
    variation_setting: z.enum(FAST_VIDEO_VARIATIONS),
  }),
  settings: z.object({
    kling_resolution: z.enum(["480p", "1080p"]).optional(),
    duration_seconds: z.number().int().min(MIN_FAST_TRACK_SECONDS).max(MAX_FAST_TRACK_SECONDS).default(5),
    /** One reel's clips share this key so they count once toward the beta daily cap. */
    batch_key: z.string().regex(/^reel-[a-z0-9-]{8,60}$/).optional(),
    /** A Visio job's budget: the clip's units count against it before anything is reserved. */
    visio_budget: z.string().uuid().optional(),
    /** Save to My videos when the provider accepts it, and finish on the server if the tab closes. */
    save_to_gallery: z.boolean().optional(),
    model: z.string().optional().nullable(),
    /** Sync lips to audio: the trimmed WAV uploaded to the creator's reference storage. */
    lip_sync: z.object({
      // Absent only for a request preview; a real generation always carries the trimmed WAV.
      audio_path: z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.wav$/, "Re-trim the audio, then try again.").optional(),
      audio_reference_id: z.string().uuid(),
    }).optional().nullable(),
  }),
})

export type FastVideoRequest = z.infer<typeof fastVideoRequestSchema>
