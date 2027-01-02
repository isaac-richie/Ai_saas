export interface GenerationRequest {
    prompt: string;
    negative_prompt?: string;
    image_prompt?: string; // Used for image-to-video as starting frame or reference
    /** Driving audio for lip-sync models (Kling AI Avatar): the real waveform, not a transcript. */
    audio_url?: string;
    kling_resolution?: "480p" | "1080p";
    end_image_prompt?: string; // Target last frame; only with image_prompt on models that support first+last frames
    reference_image_urls?: string[]; // Seedance multimodal references; never combined with first/last frames
    reference_video_urls?: string[]; // Seedance 2.5 reference videos (2–30 s each, 30 s total); never with first/last frames
    reference_elements?: Array<{
        name: string;
        description: string;
        image_urls: string[];
    }>;
    output_type?: 'image' | 'video';
    width?: number;
    height?: number;
    aspect_ratio?: string;
    seed?: number;
    model?: string;
    duration_seconds?: number;
    steps?: number;
    cfg_scale?: number;
    variations?: number;
    quality?: string;
    is_generate_audio?: boolean;
    /**
     * Long Form locked media: every image or reference clip that MUST appear in the provider payload, at
     * the named field (e.g. `kling_elements[0].element_input_urls[1]`, `reference_video_urls[0]`). The adapter refuses to submit if any is
     * missing or substituted. Never set for unlocked requests.
     */
    required_inputs?: { field: string; url: string; sha256?: string }[];
    /** Where the provider should report that this task ended. */
    callback_url?: string;
}

export interface GenerationResult {
    id?: string;
    url?: string;
    content_type: 'image' | 'video';
    status: 'pending' | 'processing' | 'completed' | 'failed';
    error?: string;
    provider_check_id?: string; // ID to poll status if async
    /** The status check itself failed (network, timeout): the task's real outcome is unknown. */
    transient?: boolean;
    debug?: Record<string, unknown>;
}

export interface ProviderConfig {
    apiKey: string;
    baseUrl?: string;
}
