"use client"

import { consumeCreateShortcut, requestedCreateTab, SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { StudioOptions } from "@/interface/components/layout/StudioOptions"
import { useVisioDraft } from "@/interface/components/visio/handoff"
import { VisualReview } from "@/interface/components/visio/VisualReview"
import { ugcBudget } from "@/interface/components/visio/budget-hooks"
import { voiceAction } from "../visio/continuation"
import { productionForm, quickForm } from "./production-form"

import type * as React from "react"

import { CreateTabs } from "./CreateModeSwitch"
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle } from "@/interface/components/ui/card"
import { Button } from "@/interface/components/ui/button"
import { Input } from "@/interface/components/ui/input"
import { Textarea } from "@/interface/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/interface/components/ui/dialog"
import { MentionTextarea } from "./MentionTextarea"
import { speechFit } from "@/core/utils/ai/screen-text"
import { normalizeReferenceImage } from "./normalize-image"
import { promptBudgetFor } from "@/core/config/prompt-limits"
import { LIP_SYNC_MAX_SECONDS, prepareLipSyncAudio } from "./lip-sync-audio"
import { StudioAdPanel } from "@/interface/components/shots/StudioAdPanel"
import {
  FAST_VIDEO_ASPECT_RATIOS,
  FAST_VIDEO_VARIATIONS,
  MOTION_PRESETS,
  STYLE_PRESETS,
  type FastVideoAspectRatio,
  type FastVideoVariation,
} from "@/core/config/fast-video-presets"
import {
  DEFAULT_KIE_VIDEO_MODEL_FAMILY,
  LIP_SYNC_MODEL,
  MIN_FAST_TRACK_SECONDS,
  type KieVideoModelFamilyId,
  type VideoModelChoice,
  enabledVideoModels,
  getKieVideoModelFamilyByModel,
  isVideoModelChoice,
  maxVideoSeconds,
  modelForChoice,
  clampDurationForFamily,
  fastTrackUnitsForDuration,
  getKieVideoModelFamily,
  resolveKieVideoModelByFamily,
} from "@/core/config/kie-video-models"
import { generateFastVideo, pollFastVideoStatus, routeFastVideoToScene, persistFastVideoMedia } from "@/core/actions/fast-video"
import {
  getFastVideoStoryboard,
  replaceFastVideoStoryboard,
} from "@/core/actions/fast-video-storyboard"
import {
  createStudioAdCampaign,
  deleteStudioAdCampaign,
  listStudioAdCampaigns,
  updateStudioAdCampaignItem,
  type StudioAdCampaignWithItems,
} from "@/core/actions/studio-ad-campaigns"
import { getShots } from "@/core/actions/shots"
import type { StudioAdCampaignPlan } from "@/core/validation/studio-ad"
import {
  Loader2,
  Sparkles,
  Film,
  Clapperboard,
  Trash2,
  Download,
  Share2,
  RotateCcw,
  Save,
  WandSparkles,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  ArrowRightLeft,
  ListChecks,
  ChevronDown,
  SlidersHorizontal,
  Send,
  Copy,
  Pencil,
  Check,
  X,
  ImageIcon,
} from "@/interface/components/ui/icons"
import { buildMediaFilename } from "@/lib/download-filename"
import { saveFastVideoClipToGallery } from "@/core/actions/fast-video"
import { announceVideoSubmitted } from "@/interface/lib/video-events"
import { TakesPanel, type TakeItem } from "./TakesPanel"
import { ContinuityPanel, EMPTY_CONTINUITY_SOURCES, buildContinuityClauseFromState, continuityValuesForStorage, lockedRoleOwners, type ContinuitySources } from "./ContinuityPanel"
import { StoryboardPanel } from "./StoryboardPanel"
import { useContinuitySync } from "@/interface/hooks/useContinuitySync"
import { ShotPreviewTimeline } from "./ShotPreviewTimeline"
import { GenerationJobsPanel } from "./GenerationJobsPanel"
import { StoryboardExportPanel } from "./StoryboardExportPanel"
import { MediaReferenceManager } from "./MediaReferenceManager"
import { AspectGlyph, SegmentedPreset } from "./PresetPicker"
import { orderPresets } from "./preset-order"
import { TemplateGallery } from "./StudioPickers"
import { ShotLookSection } from "./ShotLookSection"
import { TalkButton } from "@/interface/components/visio/TalkButton"
import { VideoModelPicker } from "../video-model/VideoModelPicker"
import { PROMPT_TEMPLATES, type PromptTemplate } from "@/core/config/fast-video-templates"
import { ShotFramesPanel } from "./ShotFramesPanel"
import { MotionAdCard } from "./MotionAdCard"
import { MOTION_AD_ENABLED } from "@/core/config/feature-flags"
import { CampaignReferencesPanel, type CampaignOutputSettings } from "./CampaignReferencesPanel"
import { CampaignBriefInput, type CampaignBriefInputHandle } from "./CampaignBriefInput"
import { fitAdSettings, planAdsAction, type AdSettings } from "./ad-form"
import { CampaignAssetMeta } from "./CampaignAssetMeta"
import { FAST_TRACK_HANDOFF_KEY, joinBrief, takeIdea } from "@/core/config/handoff"
import { captureVideoFrame, fetchImageBlob, uploadFrameImage } from "./frame-capture"
import { QuickFlowSteps, QuickImageCard, useQuickImage } from "./QuickImage"
import { quickFlowStep } from "@/core/config/quick-flow"
import { continueFromShot, insertAfter, laterShotsUsing, needsCharacter } from "./storyboard-continuity"
import { generationPrompt, needsEnhancement, referenceClassificationSchema } from "@/core/validation/storyboard-direction"
import { EMPTY_CAMPAIGN_REFERENCES, campaignCharacters, campaignProducts, labelledCampaignReferences, missingReferenceMentions, missingReferenceMessage, brandSafetyReviewed, type CampaignProvenance, campaignMode, campaignPlanSummary, campaignReferenceIssues, campaignReferencesSchema, recommendedCampaignModel, type CampaignReferences } from "@/core/validation/campaign-references"
import { EMPTY_SHOT_FRAMES, frameDirective, frameIssues, hasShotFrames, shotFramesSchema, type ShotFrames } from "@/core/validation/shot-frames"
import { ReferenceLibrarySync } from "./ReferenceLibrarySync"
import { MAX_REFERENCES, labelReferences, referenceRoles, mediaReferenceSchema, mediaReferencesSchema, referenceCompatibility, referenceIsInContext, fitReferencePrompt, referencePromptBudget, resolveLockedRoles, type MediaReference } from "@/core/validation/media-reference"

import {
  SceneShotOption,
  FastVideoStudioProps,
  FastVideoDebugEvent,
  GenerationSnapshot,
  SavedFastClip,
  StoryboardItem,
  CampaignBatchItem,
  ContinuityKey,
  FAST_VIDEO_STORAGE_KEY,
  normalizeStoryboardItems,
  mapRemoteStoryboardItem,
  mapCampaignRowToPlan,
  mapCampaignRowToItems,
  recoverInterruptedItems,
  INTERRUPTED_START_MESSAGE,
  campaignRowReferences,
} from "./fast-video-studio.model"

export function FastVideoStudio({ projects }: FastVideoStudioProps) {
  const [requestPreview, setRequestPreview] = useState<{ prompt: string; model: string | null; referenceDelivery: { label: string; as: string }[] } | null>(null)
  const router = useRouter()
  const requestedMode = useSearchParams().get("mode")
  const { saveContinuity, loadContinuity } = useContinuitySync()

  const [subject, setSubject] = useState("")
  const [templateId, setTemplateId] = useState<string>(PROMPT_TEMPLATES[0]?.id || "")
  const [stylePresetId, setStylePresetId] = useState<string>("")
  const [motionPresetId, setMotionPresetId] = useState<string>("")
  const [lightingPresetId, setLightingPresetId] = useState<string>("")
  const [modelChoice, setModelChoice] = useState<VideoModelChoice>("auto")
  const [aspectRatio, setAspectRatio] = useState<FastVideoAspectRatio>("16:9")
  const [variation, setVariation] = useState<FastVideoVariation>("balanced")
  const [durationSeconds, setDurationSeconds] = useState(5)

  const [referenceImageUrl, setReferenceImageUrl] = useState<string>("")
  const [referenceLibrary, setReferenceLibrary] = useState<MediaReference[]>([])
  const [isReferenceSyncing, setIsReferenceSyncing] = useState(false)
  const [isUploading, setIsUploading] = useState(false)

  const [status, setStatus] = useState<"idle" | "processing" | "completed" | "failed">("idle")
  const [statusMessage, setStatusMessage] = useState("Ready")
  const [taskId, setTaskId] = useState<string | null>(null)
  const [traceId, setTraceId] = useState<string | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [useDirectVideoUrl, setUseDirectVideoUrl] = useState(false)
  const [debugEvents, setDebugEvents] = useState<FastVideoDebugEvent[]>([])
  const [finalPrompt, setFinalPrompt] = useState<string>("")
  const [savedClips, setSavedClips] = useState<SavedFastClip[]>([])
  const [storyboardItems, setStoryboardItems] = useState<StoryboardItem[]>([])
  const tabs = useContext(CreateTabs)
  const setCount = tabs?.setCount
  useEffect(() => { setCount?.(storyboardItems.length) }, [setCount, storyboardItems.length])
  const [localTab, setLocalTab] = useState<"builder" | "ads" | "storyboard">("builder")
  const savedTab = tabs?.savedTab ?? localTab
  const setActiveTab = tabs?.setActiveTab ?? setLocalTab
  const activeTab = requestedCreateTab(requestedMode) ?? savedTab
  const [continuityEnabled, setContinuityEnabled] = useState(false)
  const [continuityLocks, setContinuityLocks] = useState<Record<ContinuityKey, boolean>>({
    character: false,
    wardrobe: false,
    location: false,
    lighting: false,
    colorGrade: false,
    cameraStyle: false,
  })
  const [continuityValues, setContinuityValues] = useState<Record<ContinuityKey, string>>({
    character: "",
    wardrobe: "",
    location: "",
    lighting: "",
    colorGrade: "",
    cameraStyle: "",
  })
  // Sync lips to audio: which applied audio reference drives the mouth (null = off).
  const [lipSyncAudioId, setLipSyncAudioId] = useState<string | null>(null)
  // Once the creator flips the switch themselves, we stop choosing for them.
  const [lipSyncTouched, setLipSyncTouched] = useState(false)
  const [continuitySources, setContinuitySources] = useState<ContinuitySources>(EMPTY_CONTINUITY_SOURCES)
  const [activeSavedClipId, setActiveSavedClipId] = useState<string | null>(null)
  const [downloadName, setDownloadName] = useState<string>("")
  const [isGenerating, setIsGenerating] = useState(false)
  const [isPromoting, setIsPromoting] = useState(false)
  const [isSavingOutput, setIsSavingOutput] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const generationSnapshotRef = useRef<GenerationSnapshot | null>(null)
  // Storyboard card the next builder generation fills in; consumed by handleGenerate.
  const storyboardTargetRef = useRef<string | null>(null)
  const [generatingStoryboardId, setGeneratingStoryboardId] = useState<string | null>(null)
  const [approvingStoryboardId, setApprovingStoryboardId] = useState<string | null>(null)
  const [addingReferencesStoryboardId, setAddingReferencesStoryboardId] = useState<string | null>(null)
  const [storyboardGenerateRequest, setStoryboardGenerateRequest] = useState(0)
  // Temporal Start / End Frames: kept apart from the media reference library.
  const [shotFrames, setShotFrames] = useState<ShotFrames>(EMPTY_SHOT_FRAMES)
  const [isFrameBusy, setIsFrameBusy] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [styleSearch, setStyleSearch] = useState("")
  const [motionSearch, setMotionSearch] = useState("")
  const [favoriteStyleIds, setFavoriteStyleIds] = useState<string[]>([])
  const [favoriteMotionIds, setFavoriteMotionIds] = useState<string[]>([])
  const [recentStyleIds, setRecentStyleIds] = useState<string[]>([])
  const [recentMotionIds, setRecentMotionIds] = useState<string[]>([])
  const [showAllStyleChips, setShowAllStyleChips] = useState(false)
  const [showAllMotionChips, setShowAllMotionChips] = useState(false)
  const [isStoryboardLoading, setIsStoryboardLoading] = useState(false)
  const [isStoryboardSyncing, setIsStoryboardSyncing] = useState(false)
  const [storyboardSource, setStoryboardSource] = useState<"local" | "scene">("local")
  const [destinationMode, setDestinationMode] = useState<"append" | "create_scene" | "replace_shot">("append")
  const [newSceneName, setNewSceneName] = useState("")
  const [replaceShotId, setReplaceShotId] = useState("")
  const [sceneShotOptions, setSceneShotOptions] = useState<SceneShotOption[]>([])
  const [isSceneShotsLoading, setIsSceneShotsLoading] = useState(false)
  const [isRoutingOutput, setIsRoutingOutput] = useState(false)
  const [campaignBrief, setCampaignBrief] = useState("")
  const campaignBriefInput = useRef<CampaignBriefInputHandle>(null)
  // Optional Character / Product references; empty keeps generic UGC unchanged.
  const [campaignReferences, setCampaignReferences] = useState<CampaignReferences>(EMPTY_CAMPAIGN_REFERENCES)
  const [isCampaignReferenceBusy, setIsCampaignReferenceBusy] = useState(false)
  // Campaign output defaults from the spec: vertical 9:16, 5 s, automatic model.
  const [campaignSettings, setCampaignSettings] = useState<CampaignOutputSettings>({ aspectRatio: "9:16", durationSeconds: 5, modelOverride: null })
  const [planDetailsOpen, setPlanDetailsOpen] = useState(false)
  const campaignHasReferences = campaignMode(campaignReferences) !== "generic"
  // Reference campaigns default to Seedance (works with one image); generic keeps the planner's choice.
  const campaignModel = recommendedCampaignModel(campaignReferences, campaignSettings.modelOverride)
  const [campaignAssetCount, setCampaignAssetCount] = useState(1)
  const [campaignPlan, setCampaignPlan] = useState<StudioAdCampaignPlan | null>(null)
  const [campaignItems, setCampaignItems] = useState<CampaignBatchItem[]>([])
  const [isPlanningCampaign, setIsPlanningCampaign] = useState(false)
  const [isGeneratingCampaign, setIsGeneratingCampaign] = useState(false)
  const [campaignEngineModel, setCampaignEngineModel] = useState<string | null>(null)
  const [campaignId, setCampaignId] = useState<string | null>(null)
  const [campaignHistory, setCampaignHistory] = useState<StudioAdCampaignWithItems[]>([])
  const [isCampaignHistoryLoading, setIsCampaignHistoryLoading] = useState(false)
  useVisioDraft("ugc", text => {
    if (campaignBrief.trim() || campaignPlan || isPlanningCampaign || isGeneratingCampaign) return false
    setActiveTab("ads")
    setCampaignBrief(text)
    requestAnimationFrame(() => {
      const form = document.querySelector<HTMLDetailsElement>('details[data-production="ugc"]')
      if (form) { form.open = true; form.scrollIntoView({block:"center"}) }
    })
    return true
  })
  const [isAddingCampaignToStoryboard, setIsAddingCampaignToStoryboard] = useState(false)
  const [editingCampaignItemId, setEditingCampaignItemId] = useState<string | null>(null)
  const [editingPromptValue, setEditingPromptValue] = useState("")

  const [takes, setTakes] = useState<TakeItem[]>([])
  const [activeTakeId, setActiveTakeId] = useState<string | null>(null)
  const [approvedTakeId, setApprovedTakeId] = useState<string | null>(null)

  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || "")
  const [selectedSceneId, setSelectedSceneId] = useState<string>(projects[0]?.scenes[0]?.id || "")
  const [sessionRestored, setSessionRestored] = useState(false)
  const currentReferences = useMemo(() => referenceLibrary.filter((ref) => referenceIsInContext(ref, selectedProjectId || null, selectedSceneId || null)), [referenceLibrary, selectedProjectId, selectedSceneId])
  const updateCurrentReferences = useCallback((update: React.SetStateAction<MediaReference[]>) => {
    setReferenceLibrary((current) => {
      const inContext = (ref: MediaReference) => referenceIsInContext(ref, selectedProjectId || null, selectedSceneId || null)
      const next = typeof update === "function" ? update(current.filter(inContext)) : update
      return [...current.filter((ref) => !inContext(ref)), ...next]
    })
  }, [selectedProjectId, selectedSceneId])

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  )
  const selectedScene = useMemo(
    () => selectedProject?.scenes.find((scene) => scene.id === selectedSceneId) || null,
    [selectedProject, selectedSceneId]
  )
  const hasStoryboardDestination = Boolean(selectedProjectId && selectedSceneId)

  // What this shot asks of its model: Auto picks from it, and models that can't do it are greyed out.
  const shotNeeds = useMemo(() => {
    const applied = currentReferences.filter((ref) => ref.applied)
    const guides = applied.filter((ref) => ref.target === "director")
    return {
      seconds: durationSeconds,
      exactFrame: hasShotFrames(shotFrames) || Boolean(referenceImageUrl) || applied.some((ref) => ref.target === "provider"),
      referenceImages: guides.filter((ref) => ref.mediaType === "image").length,
      referenceVideos: guides.filter((ref) => ref.mediaType === "video").length,
    }
  }, [currentReferences, durationSeconds, referenceImageUrl, shotFrames])
  const activeModelFamily = useMemo(() => modelForChoice(modelChoice, shotNeeds), [modelChoice, shotNeeds])
  const modelFamilyId = activeModelFamily.id
  /** Auto can always move to a model that opens on a frame, so the frame controls stay available. */
  const frameFamily = modelChoice === "auto" ? modelForChoice("auto", { ...shotNeeds, exactFrame: true }) : activeModelFamily
  const lengthRange = modelChoice === "auto" ? { min: MIN_FAST_TRACK_SECONDS, max: maxVideoSeconds() } : { min: activeModelFamily.minSeconds, max: activeModelFamily.maxSeconds }
  const chooseModel = (choice: VideoModelChoice) => {
    const next = modelForChoice(choice, shotNeeds)
    const seconds = clampDurationForFamily(durationSeconds, next)
    if (seconds !== durationSeconds) toast.message(`${next.label} makes ${next.minSeconds} to ${next.maxSeconds} seconds, so the length is now ${seconds}.`)
    setModelChoice(choice)
  }
  // Each model accepts a different length range; keep the chosen length inside it.
  useEffect(() => {
    setDurationSeconds((current) => clampDurationForFamily(current, activeModelFamily))
  }, [activeModelFamily])
  // Tags (@image1…) come from the full panel order, so prompts match what the creator sees.
  const labelledReferences = useMemo(() => labelReferences(currentReferences), [currentReferences])
  // Singing or speaking audio means the creator wants lips to follow it: switch lip-sync on by default.
  const speechAudioId = labelledReferences.find((ref) => ref.mediaType === "audio" && ref.applied && referenceRoles(ref).some((role) => ["lip-sync", "dialogue", "voiceover"].includes(role)))?.id ?? null
  // Lip-sync counts only while its audio is attached and applied; a removed or unapplied file is ignored.
  const activeLipSyncId = lipSyncAudioId && labelledReferences.some((ref) => ref.id === lipSyncAudioId && ref.mediaType === "audio" && ref.applied) ? lipSyncAudioId : null
  const lipSyncDefault = !lipSyncTouched && !activeLipSyncId ? speechAudioId : null
  useEffect(() => {
    if (lipSyncDefault) setLipSyncAudioId(lipSyncDefault)
  }, [lipSyncDefault])
  const continuityClause = useMemo(
    () => buildContinuityClauseFromState(continuityEnabled, continuityLocks, continuityValues, continuitySources, labelledReferences),
    [continuityEnabled, continuityLocks, continuityValues, continuitySources, labelledReferences]
  )
  /** Only applied references go out, with locked channels taking their roles from other references. */
  const buildGenerationReferences = useCallback(() => structuredClone(
    resolveLockedRoles(labelledReferences, lockedRoleOwners(continuityEnabled, continuityLocks, continuitySources, labelledReferences))
      .filter((ref) => ref.applied)
  ), [labelledReferences, continuityEnabled, continuityLocks, continuitySources])
  // Each model reads a different amount of prompt (Kling 3.0: 2,500; Seedance: ~20,000); budget for the one in use.
  const budgetModel = activeLipSyncId ? LIP_SYNC_MODEL : activeModelFamily.i2vModel
  const promptBudget = useMemo(() => referencePromptBudget(
    continuityClause ? `${subject.trim()}, ${continuityClause}` : subject.trim(),
    buildGenerationReferences(),
    promptBudgetFor(budgetModel),
  ), [continuityClause, buildGenerationReferences, subject, budgetModel])
  // Long briefs are condensed by the AI director and shown for approval before anything is generated.
  const [condenseReview, setCondenseReview] = useState<{ original: string; prompt: string; from: number; to: number; target: number; kept: string[]; dropped: string[]; structured: boolean } | null>(null)
  const [isCondensing, setIsCondensing] = useState(false)
  const condenseApprovedRef = useRef(false)
  const [generateAfterCondense, setGenerateAfterCondense] = useState(0)
  // "Generate image" (developer brief, issue 1): the Assistant Director's Output Type picks what the main button makes.
  // "image" is the 4-step flow (Prompt → Still → Approve → Animate), the default; "video" skips to video.
  const [createKind, setCreateKind] = useState<"video" | "image">("image")
  const [adProvider, setAdProvider] = useState<"openai" | "runway" | "kie">("openai")
  const quickImage = useQuickImage()
  const [animatingStill, setAnimatingStill] = useState(false)
  const [generateAfterStill, setGenerateAfterStill] = useState(0)
  /** The still the current video was started from, so the steps know Approve is done. */
  const [animatedStillUrl, setAnimatedStillUrl] = useState<string | null>(null)

  const filteredStyles = useMemo(() => {
    const q = styleSearch.trim().toLowerCase()
    if (!q) return STYLE_PRESETS
    return STYLE_PRESETS.filter((preset) => preset.name.toLowerCase().includes(q))
  }, [styleSearch])

  const filteredMotions = useMemo(() => {
    const q = motionSearch.trim().toLowerCase()
    if (!q) return MOTION_PRESETS
    return MOTION_PRESETS.filter((preset) => preset.name.toLowerCase().includes(q))
  }, [motionSearch])

  const styleChipList = useMemo(() => orderPresets(filteredStyles, {
    pinnedIds: favoriteStyleIds, recentIds: recentStyleIds, selectedId: stylePresetId,
    expanded: showAllStyleChips, searching: Boolean(styleSearch.trim()),
  }), [favoriteStyleIds, filteredStyles, recentStyleIds, styleSearch, stylePresetId, showAllStyleChips])

  const motionChipList = useMemo(() => orderPresets(filteredMotions, {
    pinnedIds: favoriteMotionIds, recentIds: recentMotionIds, selectedId: motionPresetId,
    expanded: showAllMotionChips, searching: Boolean(motionSearch.trim()),
  }), [favoriteMotionIds, filteredMotions, recentMotionIds, motionSearch, motionPresetId, showAllMotionChips])


  const handleLoadClip = (clip: SavedFastClip) => {
    setActiveSavedClipId(clip.id)
    setVideoUrl(clip.url)
    setFinalPrompt(clip.prompt)
    setSubject(clip.subject)
    setAspectRatio(clip.aspectRatio)
    setVariation(clip.variation)
    setDurationSeconds(clip.durationSeconds)
    setStatus("completed")
    setStatusMessage("Loaded from saved clips")
    setTaskId(clip.taskId)
    setModelChoice(clip.modelFamilyId || "auto")
    setUseDirectVideoUrl(false)
    generationSnapshotRef.current = { ...clip, modelFamilyId: clip.modelFamilyId || DEFAULT_KIE_VIDEO_MODEL_FAMILY }
    restoreReferences(clip.mediaReferences || [])
  }

  const restoreReferences = (references: MediaReference[]) => {
    const validated = mediaReferencesSchema.safeParse(references)
    if (!validated.success) { toast.error("This saved reference setup is invalid. Please reattach the files."); return }
    updateCurrentReferences(validated.data.map((ref) => ({
      ...ref, projectId: selectedProjectId || null, sceneId: selectedSceneId || null,
      id: referenceIsInContext(ref, selectedProjectId || null, selectedSceneId || null) ? ref.id : crypto.randomUUID(),
      scope: !selectedProjectId || (ref.scope === "scene" && !selectedSceneId) ? "shot" : ref.scope,
    })))
  }

  const applyTemplate = (template: PromptTemplate) => {
    const before = { subject, stylePresetId, motionPresetId, templateId }
    setSubject(template.prompt)
    setTemplateId(template.id)
    if (template.stylePresetId) applyStylePreset(template.stylePresetId)
    if (template.motionPresetId) applyMotionPreset(template.motionPresetId)
    // Templates replace the prompt, so the previous draft is always one click away.
    toast.message(`${template.label} template applied`, {
      id: "fast-video-template",
      description: "Prompt, style and motion updated. Everything stays editable.",
      action: before.subject.trim() && before.subject.trim() !== template.prompt ? {
        label: "Undo",
        onClick: () => {
          setSubject(before.subject)
          setStylePresetId(before.stylePresetId)
          setMotionPresetId(before.motionPresetId)
          setTemplateId(before.templateId)
        },
      } : undefined,
    })
  }

  const applyStylePreset = (id: string) => {
    setStylePresetId(id)
    if (id) setRecentStyleIds((prev) => [id, ...prev.filter((entry) => entry !== id)].slice(0, 20))
  }

  const applyMotionPreset = (id: string) => {
    setMotionPresetId(id)
    if (id) setRecentMotionIds((prev) => [id, ...prev.filter((entry) => entry !== id)].slice(0, 20))
  }

  const toggleFavoriteStyle = (id: string) => {
    setFavoriteStyleIds((prev) => (prev.includes(id) ? prev.filter((entry) => entry !== id) : [id, ...prev].slice(0, 20)))
  }

  const toggleFavoriteMotion = (id: string) => {
    setFavoriteMotionIds((prev) => (prev.includes(id) ? prev.filter((entry) => entry !== id) : [id, ...prev].slice(0, 20)))
  }

  useEffect(() => {
    if (!videoUrl) return
    setDownloadName((current) => {
      if (current.trim()) return current
      return buildMediaFilename({
        base: subject || "fast-video",
        kind: "video",
        url: videoUrl,
      })
    })
  }, [subject, videoUrl])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(FAST_VIDEO_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as {
        subject?: string
        templateId?: string
        stylePresetId?: string
        motionPresetId?: string
        lightingPresetId?: string
        modelFamilyId?: KieVideoModelFamilyId
        modelChoice?: unknown
        aspectRatio?: FastVideoAspectRatio
        variation?: FastVideoVariation
        durationSeconds?: number
        referenceImageUrl?: string
        referenceLibrary?: MediaReference[]
        shotFrames?: unknown
        campaignReferences?: unknown
        campaignSettings?: CampaignOutputSettings
        status?: "idle" | "processing" | "completed" | "failed"
        statusMessage?: string
        taskId?: string | null
        traceId?: string | null
        videoUrl?: string | null
        finalPrompt?: string
        savedClips?: SavedFastClip[]
        takes?: TakeItem[]
        activeTakeId?: string | null
        approvedTakeId?: string | null
        storyboardItems?: StoryboardItem[]
        continuityEnabled?: boolean
        continuityLocks?: Record<ContinuityKey, boolean>
        continuityValues?: Record<ContinuityKey, string>
        continuitySources?: Partial<ContinuitySources>
        favoriteStyleIds?: string[]
        favoriteMotionIds?: string[]
        recentStyleIds?: string[]
        recentMotionIds?: string[]
        activeTab?: "builder" | "ads" | "storyboard"
        selectedProjectId?: string
        selectedSceneId?: string
        campaignBrief?: string
        campaignAssetCount?: number
        campaignPlan?: StudioAdCampaignPlan | null
        campaignItems?: CampaignBatchItem[]
        campaignEngineModel?: string | null
        campaignId?: string | null
        generationSnapshot?: GenerationSnapshot | null
      }

      if (typeof parsed.subject === "string") setSubject(parsed.subject)
      if (typeof parsed.templateId === "string") setTemplateId(parsed.templateId)
      if (typeof parsed.stylePresetId === "string") setStylePresetId(parsed.stylePresetId)
      if (typeof parsed.motionPresetId === "string") setMotionPresetId(parsed.motionPresetId)
      if (typeof parsed.lightingPresetId === "string") setLightingPresetId(parsed.lightingPresetId)
      // Drafts from before Auto always say Kling, picked or not; only a different model was a real choice.
      if (isVideoModelChoice(parsed.modelChoice)) setModelChoice(parsed.modelChoice)
      else if (parsed.modelFamilyId === "seedance") setModelChoice("seedance")
      if (parsed.aspectRatio) setAspectRatio(parsed.aspectRatio)
      if (parsed.variation) setVariation(parsed.variation)
      if (typeof parsed.durationSeconds === "number") setDurationSeconds(parsed.durationSeconds)
      if (typeof parsed.referenceImageUrl === "string") setReferenceImageUrl(parsed.referenceImageUrl)
      if (Array.isArray(parsed.referenceLibrary)) setReferenceLibrary(parsed.referenceLibrary.slice(0, 120).flatMap((ref) => {
        const result = mediaReferenceSchema.safeParse(ref)
        return result.success ? [result.data] : []
      }))
      if (parsed.campaignSettings && typeof parsed.campaignSettings.aspectRatio === "string" && typeof parsed.campaignSettings.durationSeconds === "number") {
        setCampaignSettings({ aspectRatio: parsed.campaignSettings.aspectRatio, durationSeconds: parsed.campaignSettings.durationSeconds, modelOverride: enabledVideoModels().find((family) => family.id === parsed.campaignSettings?.modelOverride)?.id ?? null })
      }
      if (parsed.campaignReferences) {
        const refs = campaignReferencesSchema.safeParse(parsed.campaignReferences)
        if (refs.success) setCampaignReferences(refs.data)
      }
      if (parsed.shotFrames) {
        const frames = shotFramesSchema.safeParse(parsed.shotFrames)
        if (frames.success) setShotFrames(frames.data)
      }
      if (parsed.status) setStatus(parsed.status)
      if (typeof parsed.statusMessage === "string") setStatusMessage(parsed.statusMessage)
      if (typeof parsed.taskId === "string" || parsed.taskId === null) setTaskId(parsed.taskId ?? null)
      if (typeof parsed.traceId === "string" || parsed.traceId === null) setTraceId(parsed.traceId ?? null)
      if (typeof parsed.videoUrl === "string" || parsed.videoUrl === null) setVideoUrl(parsed.videoUrl ?? null)
      if (typeof parsed.finalPrompt === "string") setFinalPrompt(parsed.finalPrompt)
      if (Array.isArray(parsed.savedClips)) setSavedClips(parsed.savedClips.slice(0, 24))
      if (Array.isArray(parsed.takes)) setTakes(parsed.takes.slice(0, 50))
      if (typeof parsed.activeTakeId === "string" || parsed.activeTakeId === null) setActiveTakeId(parsed.activeTakeId ?? null)
      if (typeof parsed.approvedTakeId === "string" || parsed.approvedTakeId === null) setApprovedTakeId(parsed.approvedTakeId ?? null)
      if (Array.isArray(parsed.storyboardItems)) {
        setStoryboardItems(normalizeStoryboardItems(parsed.storyboardItems))
        setStoryboardSource("local")
      }
      if (typeof parsed.continuityEnabled === "boolean") setContinuityEnabled(parsed.continuityEnabled)
      if (parsed.continuityLocks) setContinuityLocks((prev) => ({ ...prev, ...parsed.continuityLocks }))
      if (parsed.continuityValues) setContinuityValues((prev) => ({ ...prev, ...parsed.continuityValues }))
      if (parsed.continuitySources) setContinuitySources((prev) => ({ ...prev, ...parsed.continuitySources }))
      if (Array.isArray(parsed.favoriteStyleIds)) setFavoriteStyleIds(parsed.favoriteStyleIds.slice(0, 20))
      if (Array.isArray(parsed.favoriteMotionIds)) setFavoriteMotionIds(parsed.favoriteMotionIds.slice(0, 20))
      if (Array.isArray(parsed.recentStyleIds)) setRecentStyleIds(parsed.recentStyleIds.slice(0, 20))
      if (Array.isArray(parsed.recentMotionIds)) setRecentMotionIds(parsed.recentMotionIds.slice(0, 20))
      if (parsed.activeTab === "builder" || parsed.activeTab === "ads" || parsed.activeTab === "storyboard") setActiveTab(parsed.activeTab)
      if (typeof parsed.selectedProjectId === "string" && projects.some((project) => project.id === parsed.selectedProjectId)) {
        setSelectedProjectId(parsed.selectedProjectId)
        const project = projects.find((entry) => entry.id === parsed.selectedProjectId)
        if (typeof parsed.selectedSceneId === "string" && project?.scenes.some((scene) => scene.id === parsed.selectedSceneId)) {
          setSelectedSceneId(parsed.selectedSceneId)
        }
      }
      if (typeof parsed.campaignBrief === "string") setCampaignBrief(parsed.campaignBrief)
      if (typeof parsed.campaignAssetCount === "number" && Number.isInteger(parsed.campaignAssetCount) && parsed.campaignAssetCount >= 1 && parsed.campaignAssetCount <= 5) setCampaignAssetCount(parsed.campaignAssetCount)
      if (parsed.campaignPlan) setCampaignPlan(parsed.campaignPlan)
      if (Array.isArray(parsed.campaignItems)) setCampaignItems(recoverInterruptedItems(parsed.campaignItems))
      if (typeof parsed.campaignEngineModel === "string" || parsed.campaignEngineModel === null) setCampaignEngineModel(parsed.campaignEngineModel ?? null)
      if (typeof parsed.campaignId === "string" || parsed.campaignId === null) setCampaignId(parsed.campaignId ?? null)
      if (parsed.generationSnapshot) {
        generationSnapshotRef.current = parsed.generationSnapshot
      } else if (parsed.taskId && parsed.status === "processing") {
        // Older sessions predate snapshot persistence; reconstruct enough context
        // to finish polling and save the completed clip after navigation.
        generationSnapshotRef.current = {
          subject: parsed.subject || "Fast video",
          prompt: parsed.finalPrompt || parsed.subject || "Fast video",
          aspectRatio: parsed.aspectRatio || "16:9",
          variation: parsed.variation || "balanced",
          durationSeconds: typeof parsed.durationSeconds === "number" ? parsed.durationSeconds : 5,
          modelFamilyId: parsed.modelFamilyId || DEFAULT_KIE_VIDEO_MODEL_FAMILY,
        }
      }
    } catch {
      // Ignore bad local cache
    } finally {
      setSessionRestored(true)
    }
  }, [projects, setActiveTab])

  useEffect(() => {
    if (!sessionRestored) return
    try {
      window.localStorage.setItem(
        FAST_VIDEO_STORAGE_KEY,
        JSON.stringify({
          subject,
          templateId,
          stylePresetId,
          motionPresetId,
          lightingPresetId,
          modelFamilyId,
          modelChoice,
          aspectRatio,
          variation,
          durationSeconds,
          referenceImageUrl,
          referenceLibrary,
          shotFrames,
          campaignReferences,
          campaignSettings,
          status,
          statusMessage,
          taskId,
          traceId,
          videoUrl,
          finalPrompt,
          savedClips: savedClips.slice(0, 24),
          takes: takes.slice(0, 50),
          activeTakeId,
          approvedTakeId,
          storyboardItems: storyboardItems.slice(0, 60),
          continuityEnabled,
          continuityLocks,
          continuityValues,
          continuitySources,
          favoriteStyleIds: favoriteStyleIds.slice(0, 20),
          favoriteMotionIds: favoriteMotionIds.slice(0, 20),
          recentStyleIds: recentStyleIds.slice(0, 20),
          recentMotionIds: recentMotionIds.slice(0, 20),
          activeTab,
          selectedProjectId,
          selectedSceneId,
          campaignBrief,
          campaignAssetCount,
          campaignPlan,
          campaignItems,
          campaignEngineModel,
          campaignId,
          generationSnapshot: generationSnapshotRef.current,
        })
      )
    } catch {
      // Ignore write failure
    }
  }, [
    subject,
    templateId,
    stylePresetId,
    motionPresetId,
    lightingPresetId,
    shotFrames,
    campaignReferences,
    campaignSettings,
    modelFamilyId,
    modelChoice,
    aspectRatio,
    variation,
    durationSeconds,
    referenceImageUrl,
    referenceLibrary,
    status,
    statusMessage,
    taskId,
    traceId,
    videoUrl,
    finalPrompt,
    savedClips,
    takes,
    activeTakeId,
    approvedTakeId,
    storyboardItems,
    continuityEnabled,
    continuityLocks,
    continuityValues,
    continuitySources,
    favoriteStyleIds,
    favoriteMotionIds,
    recentStyleIds,
    recentMotionIds,
    activeTab,
    selectedProjectId,
    selectedSceneId,
    campaignBrief,
    campaignAssetCount,
    campaignPlan,
    campaignItems,
    campaignEngineModel,
    campaignId,
    sessionRestored,
  ])

  useEffect(() => {
    if (!hasStoryboardDestination) {
      setStoryboardSource("local")
      return
    }

    let cancelled = false

    const loadStoryboard = async () => {
      setIsStoryboardLoading(true)
      try {
        const res = await getFastVideoStoryboard(selectedSceneId)
        if (cancelled) return

        if (res.error) {
          setStoryboardSource("local")
          toast.error(res.error)
          return
        }

        setStoryboardItems((res.data || []).map(mapRemoteStoryboardItem))
        setStoryboardSource("scene")
      } catch (error: unknown) {
        if (!cancelled) {
          setStoryboardSource("local")
          toast.error(error instanceof Error ? error.message : "Failed to load storyboard")
        }
      } finally {
        if (!cancelled) {
          setIsStoryboardLoading(false)
        }
      }
    }

    void loadStoryboard()

    return () => {
      cancelled = true
    }
  }, [hasStoryboardDestination, selectedSceneId])

  const persistStoryboardItems = async (nextItems: StoryboardItem[], opts?: { successMessage?: string; suppressSuccess?: boolean }) => {
    if (!hasStoryboardDestination) {
      setStoryboardSource("local")
      return true
    }

    setIsStoryboardSyncing(true)
    try {
      const payload = normalizeStoryboardItems(nextItems)
      const res = await replaceFastVideoStoryboard({
        projectId: selectedProjectId,
        sceneId: selectedSceneId,
        items: payload.map((item) => ({
          id: item.id,
          sourceClipId: item.sourceClipId,
          url: item.url,
          subject: item.subject,
          prompt: item.prompt,
          durationSeconds: item.durationSeconds,
          modelFamilyId: item.modelFamilyId,
          sceneGroup: item.sceneGroup,
          note: item.note,
          status: item.status,
          createdAt: item.createdAt,
          mediaReferences: item.mediaReferences,
        })),
      })

      if (res.error) {
        toast.error(res.error)
        return false
      }

      setStoryboardSource("scene")
      if (opts?.successMessage && !opts.suppressSuccess) {
        toast.success(opts.successMessage)
      }
      return true
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to sync storyboard")
      return false
    } finally {
      setIsStoryboardSyncing(false)
    }
  }

  const saveClip = useCallback((clip: SavedFastClip) => {
    setSavedClips((prev) => {
      const dedup = prev.filter((item) => item.id !== clip.id && !(item.taskId && clip.taskId && item.taskId === clip.taskId) && item.url !== clip.url)
      return [clip, ...dedup].slice(0, 24)
    })

    setTakes((prev) => [...prev, {
      snapshot: generationSnapshotRef.current ? structuredClone(generationSnapshotRef.current) : undefined,
      id: clip.id,
      takeNumber: prev.length + 1,
      prompt: clip.subject,
      compiledPrompt: clip.prompt,
      modelVersionUsed: clip.modelFamilyId || null,
      status: "completed",
      outputUrl: clip.url,
      thumbnailUrl: null,
      durationSeconds: clip.durationSeconds,
      aspectRatio: clip.aspectRatio,
      createdAt: clip.createdAt,
      mediaReferences: clip.mediaReferences,
    }])
    setActiveTakeId(clip.id)
    setApprovedTakeId((current) => current || clip.id)

    void (async () => {
      try {
        const result = await saveFastVideoClipToGallery({
          url: clip.url,
          prompt: clip.prompt,
          subject: clip.subject,
          durationSeconds: clip.durationSeconds,
          projectId: clip.projectId ?? (selectedProjectId || null),
          mediaReferences: clip.mediaReferences,
          shotFrames: clip.shotFrames ?? null,
          modelFamilyId: clip.modelFamilyId,
          taskId: clip.taskId ?? null,
        })
        if (result.error) toast.error(`Clip kept locally. Gallery save failed: ${result.error}`)
      } catch {
        toast.error("Clip kept locally, but gallery sync failed. Retry saving when connected.")
      }
    })()
  }, [selectedProjectId])

  // Provider URLs expire; upgrade a saved clip to a durable storage URL in the
  // background so the scratch list keeps playing after expiry. Best-effort.
  const persistClipMedia = useCallback(async (clipId: string, url: string) => {
    if (!url || url.includes("/storage/v1/object/public/renders/")) return
    try {
      const res = await persistFastVideoMedia(url)
      const durable = res.data?.url
      if (!durable || durable === url) return
      setSavedClips((prev) => prev.map((item) => (item.id === clipId ? { ...item, url: durable } : item)))
      setVideoUrl((prev) => (prev === url ? durable : prev))
      setUseDirectVideoUrl(false)
    } catch {
      // keep the temp URL; preview players already fall back gracefully
    }
  }, [])

  const addToStoryboard = (input: {
    sourceClipId?: string | null
    url: string
    subject: string
    prompt: string
    durationSeconds: number
    modelFamilyId?: KieVideoModelFamilyId
    campaignProvenance?: CampaignProvenance | null
  }) => {
    if (!input.url) {
      toast.error("No media available to add")
      return
    }
    const item: StoryboardItem = {
      id: crypto.randomUUID(),
      sourceClipId: input.sourceClipId ?? null,
      url: input.url,
      subject: input.subject || "Storyboard shot",
      prompt: input.prompt,
      durationSeconds: input.durationSeconds,
      modelFamilyId: input.modelFamilyId,
      sceneGroup: "Scene A",
      note: "",
      status: "ready",
      createdAt: new Date().toISOString(),
      mediaReferences: savedClips.find((clip) => clip.id === input.sourceClipId || clip.url === input.url)?.mediaReferences
        || (input.url === videoUrl ? generationSnapshotRef.current?.mediaReferences : undefined),
      ...(input.campaignProvenance ? { campaignProvenance: input.campaignProvenance } : {}),
    }
    const nextItems = normalizeStoryboardItems([item, ...storyboardItems])
    setStoryboardItems(nextItems)
    setActiveTab("storyboard")
    void persistStoryboardItems(nextItems, {
      successMessage: hasStoryboardDestination ? "Added to storyboard and synced" : "Added to storyboard",
    })
    if (!hasStoryboardDestination) {
      toast.success("Added to storyboard")
    }
  }

  const updateStoryboardNote = (id: string, note: string) => {
    setStoryboardItems((prev) => prev.map((item) => (item.id === id ? { ...item, note } : item)))
  }

  const saveStoryboardNote = async (id: string) => {
    const nextItems = normalizeStoryboardItems(
      storyboardItems.map((item) => (item.id === id ? { ...item, note: item.note.trim() } : item))
    )
    setStoryboardItems(nextItems)
    const synced = await persistStoryboardItems(nextItems, { suppressSuccess: true })
    if (synced) {
      toast.success("Director note saved")
    }
  }

  const removeStoryboardItem = (id: string) => {
    const nextItems = storyboardItems.filter((item) => item.id !== id)
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, {
      successMessage: hasStoryboardDestination ? "Shot removed and storyboard synced" : "Shot removed",
    })
    if (!hasStoryboardDestination) {
      toast.success("Shot removed")
    }
  }

  const duplicateStoryboardItem = (id: string) => {
    const target = storyboardItems.find((item) => item.id === id)
    if (!target) return
    const duplicate: StoryboardItem = {
      ...target,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    }
    const nextItems = normalizeStoryboardItems([duplicate, ...storyboardItems])
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, {
      successMessage: hasStoryboardDestination ? "Shot duplicated and synced" : "Shot duplicated",
    })
    if (!hasStoryboardDestination) {
      toast.success("Shot duplicated")
    }
  }

  const updateStoryboardGroup = (id: string, sceneGroup: "Scene A" | "Scene B" | "Scene C") => {
    const nextItems = storyboardItems.map((item) => (item.id === id ? { ...item, sceneGroup } : item))
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, { suppressSuccess: true })
  }

  const reorderStoryboardItems = (draggedId: string, targetId: string) => {
    if (draggedId === targetId) return
    const from = storyboardItems.findIndex((entry) => entry.id === draggedId)
    const to = storyboardItems.findIndex((entry) => entry.id === targetId)
    if (from < 0 || to < 0) return

    const nextItems = [...storyboardItems]
    const [moved] = nextItems.splice(from, 1)
    nextItems.splice(to, 0, moved)
    const normalized = normalizeStoryboardItems(nextItems)
    setStoryboardItems(normalized)
    void persistStoryboardItems(normalized, { suppressSuccess: true })
  }

  const clearStoryboardGroup = (group: "Scene A" | "Scene B" | "Scene C") => {
    const count = storyboardItems.filter((item) => item.sceneGroup === group).length
    if (count === 0) {
      toast.message(`No shots in ${group}`)
      return
    }
    const nextItems = storyboardItems.filter((item) => item.sceneGroup !== group)
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, {
      successMessage: hasStoryboardDestination
        ? `Cleared ${count} shot(s) from ${group} and synced`
        : `Cleared ${count} shot(s) from ${group}`,
    })
    if (!hasStoryboardDestination) {
      toast.success(`Cleared ${count} shot(s) from ${group}`)
    }
  }

  const duplicateStoryboardGroupToNext = (group: "Scene A" | "Scene B" | "Scene C") => {
    const cycle: Array<"Scene A" | "Scene B" | "Scene C"> = ["Scene A", "Scene B", "Scene C"]
    const currentIndex = cycle.indexOf(group)
    const targetGroup = cycle[(currentIndex + 1) % cycle.length]
    const source = storyboardItems.filter((item) => item.sceneGroup === group)
    if (source.length === 0) {
      toast.message(`No shots in ${group} to duplicate`)
      return
    }

    const duplicates = source.map((item) => ({
      ...item,
      id: crypto.randomUUID(),
      sceneGroup: targetGroup,
      createdAt: new Date().toISOString(),
    }))
    const nextItems = normalizeStoryboardItems([...duplicates, ...storyboardItems])
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, {
      successMessage: hasStoryboardDestination
        ? `Duplicated ${source.length} shot(s) from ${group} to ${targetGroup} and synced`
        : `Duplicated ${source.length} shot(s) from ${group} to ${targetGroup}`,
    })
    if (!hasStoryboardDestination) {
      toast.success(`Duplicated ${source.length} shot(s) from ${group} to ${targetGroup}`)
    }
  }

  const copyStoryboardGroupShotList = async (group: "Scene A" | "Scene B" | "Scene C") => {
    const source = storyboardItems.filter((item) => item.sceneGroup === group)
    if (source.length === 0) {
      toast.message(`No shots in ${group}`)
      return
    }
    const lines = source.map((item, index) => {
      const note = item.note.trim() ? ` | Note: ${item.note.trim()}` : ""
      return `${index + 1}. ${item.subject || "Storyboard shot"} (${item.durationSeconds}s)${note}`
    })
    const payload = `${group} Shot List\n${lines.join("\n")}`
    try {
      await navigator.clipboard.writeText(payload)
      toast.success(`${group} shot list copied`)
    } catch {
      toast.error("Failed to copy shot list")
    }
  }

  const updateCampaignItem = (id: string, updates: Partial<CampaignBatchItem>) => {
    setCampaignItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...updates } : item)))
  }

  const persistCampaignItem = async (item: CampaignBatchItem, updates: Partial<CampaignBatchItem>) => {
    const itemId = item.dbId || item.id
    const res = await updateStudioAdCampaignItem({
      itemId,
      status: updates.status,
      taskId: "taskId" in updates ? updates.taskId ?? null : undefined,
      traceId: "traceId" in updates ? updates.traceId ?? null : undefined,
      outputUrl: "url" in updates ? updates.url ?? null : undefined,
      error: "error" in updates ? updates.error ?? null : undefined,
      masterPrompt: updates.masterPrompt,
      durationSeconds: updates.durationSeconds,
      qualityFlags: updates.qualityFlags,
      generationModel: updates.generationModel,
    })
    if (res.error) {
      toast.error(res.error)
    }
  }

  const loadCampaignHistory = useCallback(async () => {
    setIsCampaignHistoryLoading(true)
    try {
      const res = await listStudioAdCampaigns(selectedProjectId || null)
      if (res.error) {
        toast.error(res.error)
        return
      }
      setCampaignHistory(res.data || [])
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Couldn't load your ad sets")
    } finally {
      setIsCampaignHistoryLoading(false)
    }
  }, [selectedProjectId])

  useEffect(() => {
    void loadCampaignHistory()
  }, [loadCampaignHistory])

  const openCampaign = (campaign: StudioAdCampaignWithItems) => {
    setCampaignId(campaign.id)
    setCampaignBrief(campaign.brief)
    setCampaignAssetCount(campaign.asset_count)
    setCampaignPlan(mapCampaignRowToPlan(campaign))
    setCampaignItems(mapCampaignRowToItems(campaign))
    setCampaignReferences(campaignRowReferences(campaign))
    setCampaignEngineModel(campaign.engine_model)
    setAspectRatio(
      FAST_VIDEO_ASPECT_RATIOS.includes(campaign.aspect_ratio as FastVideoAspectRatio)
        ? (campaign.aspect_ratio as FastVideoAspectRatio)
        : aspectRatio
    )
    setDurationSeconds(campaign.duration_seconds)
    toast.success("Ad set loaded")
  }

  const handlePlanCampaign = async () => {
    const brief = campaignBrief.trim() || subject.trim()
    if (brief.length < 8) {
      toast.error("Add a short brief first")
      return
    }

    const activeReferences = campaignMode(campaignReferences) === "generic" ? null : campaignReferences
    const missingTags = missingReferenceMentions(brief, campaignReferences)
    if (missingTags.length) { toast.error(missingReferenceMessage(missingTags), { id: "campaign-references" }); return }
    if (activeReferences) {
      // Explain rights or model limits before planning, never drop a reference silently.
      const issues = campaignReferenceIssues(activeReferences, campaignModel)
      if (issues.length) { toast.error(issues.join(" "), { id: "campaign-references" }); return }
    }
    if (isCampaignReferenceBusy) { toast.message("Wait for the reference images to finish uploading."); return }

    setIsPlanningCampaign(true)
    try {
      const response = await fetch("/api/ad/direct-campaign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userIntent: brief,
          assetCount: campaignAssetCount,
          outputType: "video",
          providerTarget: "kie",
          campaignType: "ugc",
          aspectRatio: campaignSettings.aspectRatio,
          durationSeconds: campaignSettings.durationSeconds,
          campaignStyle: campaignReferences.style,
          context: {
            projectId: selectedProjectId || undefined,
            sceneId: selectedSceneId || undefined,
            generationModelHint: campaignModel ? getKieVideoModelFamily(campaignModel).label : activeModelFamily.label,
          },
          continuityAnchors: continuityClause ? [continuityClause] : [],
          ...(activeReferences ? { references: activeReferences } : {}),
        }),
      })
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; data: StudioAdCampaignPlan; engine?: { model?: string } }
        | { ok: false; error?: string }
        | null

      if (!response.ok || !payload || !("ok" in payload) || !payload.ok) {
        const message = payload && "error" in payload ? payload.error : "Ad set planning failed"
        toast.error(message || "Ad set planning failed")
        return
      }

      setCampaignPlan(payload.data)
      setCampaignEngineModel(payload.engine?.model || null)
      const localItems: CampaignBatchItem[] = payload.data.deliverables.map((item) => ({
          ...item,
          status: "planned",
          taskId: null,
          traceId: null,
          url: null,
          error: null,
        }))
      setCampaignItems(localItems)

      const saved = await createStudioAdCampaign({
        projectId: selectedProjectId || null,
        sceneId: selectedSceneId || null,
        brief,
        plan: payload.data,
        assetCount: campaignAssetCount,
        aspectRatio: campaignSettings.aspectRatio,
        durationSeconds: campaignSettings.durationSeconds,
        engineModel: payload.engine?.model || null,
        references: activeReferences,
      })

      if (saved.error || !saved.data) {
        setCampaignId(null)
        toast.error(saved.error || "Ad set planned but not saved")
        return
      }

      setCampaignId(saved.data.id)
      setCampaignItems(mapCampaignRowToItems(saved.data))
      await loadCampaignHistory()
      toast.success("Ad set saved")
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Ad set planning failed")
    } finally {
      setIsPlanningCampaign(false)
    }
  }

  const provenanceFor = (item: CampaignBatchItem): CampaignProvenance | null => campaignHasReferences ? {
    campaignId, campaignItemId: item.dbId || item.id,
    characterReferenceId: campaignCharacters(campaignReferences)[0]?.id ?? null, productReferenceId: campaignProducts(campaignReferences)[0]?.id ?? null,
    style: campaignReferences.style, relationship: campaignMode(campaignReferences) === "character_product" ? campaignReferences.relationship : null,
    model: item.generationModel ?? campaignModel,
  } : null

  /** Reference campaigns need a human brand-safety review before an asset is used. */
  const needsBrandSafetyReview = (item: CampaignBatchItem) => campaignHasReferences && item.status === "completed" && !brandSafetyReviewed(item.qualityFlags)

  const handleUseCampaignItem = (item: CampaignBatchItem) => {
    if (needsBrandSafetyReview(item)) {
      toast.error("Review brand safety first", { id: "brand-safety", description: "Confirm there are no competitor logos or unapproved claims in this asset, then use it." })
      return
    }
    const safeAspectRatio = FAST_VIDEO_ASPECT_RATIOS.includes(item.aspectRatio as FastVideoAspectRatio)
      ? (item.aspectRatio as FastVideoAspectRatio)
      : aspectRatio
    setSubject(item.masterPrompt)
    setDurationSeconds(item.durationSeconds)
    setAspectRatio(safeAspectRatio)
    if (campaignMode(campaignReferences) === "generic") setModelChoice(item.modelFamilyId)
    // The ads live in their own tab; the prompt is used from Create.
    setActiveTab("builder")
    toast.success("Ad prompt loaded into Create", {
      description: "Review likeness, product details and any claims before publishing an ad.",
    })
  }

  const startCampaignItemGeneration = async (item: CampaignBatchItem) => {
    const activeReferences = campaignMode(campaignReferences) === "generic" ? null : campaignReferences
    // With references, every asset uses the chosen model so the identity lock is consistent.
    const itemFamily = (activeReferences ? recommendedCampaignModel(activeReferences, campaignSettings.modelOverride) : campaignSettings.modelOverride) ?? item.modelFamilyId
    if (activeReferences) {
      const issues = campaignReferenceIssues(activeReferences, itemFamily)
      const missingTags = missingReferenceMentions(item.masterPrompt, activeReferences)
      if (missingTags.length) issues.push(missingReferenceMessage(missingTags))
      if (issues.length) {
        updateCampaignItem(item.id, { status: "failed", error: issues.join(" ") })
        return
      }
    }
    updateCampaignItem(item.id, { status: "queued", error: null })
    void persistCampaignItem(item, { status: "queued", error: null })
    const selectedModel = resolveKieVideoModelByFamily({
      familyId: itemFamily,
      useImageToVideo: Boolean(referenceImageUrl) || (Boolean(activeReferences) && itemFamily === "kling"),
    })
    const safeAspectRatio = FAST_VIDEO_ASPECT_RATIOS.includes(item.aspectRatio as FastVideoAspectRatio)
      ? (item.aspectRatio as FastVideoAspectRatio)
      : aspectRatio

    // A start request that throws (network drop, server timeout) must not leave the ad "queued"
    // forever: nothing polls an ad without a task id, and Retry is disabled while it is queued.
    let res: Awaited<ReturnType<typeof generateFastVideo>>
    try {
      res = await generateFastVideo({
      request_type: "fast_video",
      project_id: selectedProjectId || null,
      prompt_inputs: {
        text_subject: item.masterPrompt,
        style_preset_id: item.stylePresetId || stylePresetId || null,
        motion_preset_id: item.motionPresetId || motionPresetId || null,
        lighting_preset_id: lightingPresetId || null,
        aspect_ratio: safeAspectRatio,
        reference_image: referenceImageUrl || null,
        ...(activeReferences ? { campaign_references: activeReferences } : {}),
        variation_setting: variation,
      },
      settings: {
        duration_seconds: item.durationSeconds,
        model: selectedModel,
        ...(campaignBudget.current ? { visio_budget: campaignBudget.current } : {}),
      },
    })
    } catch {
      updateCampaignItem(item.id, { status: "failed", error: INTERRUPTED_START_MESSAGE })
      void persistCampaignItem(item, { status: "failed", error: INTERRUPTED_START_MESSAGE })
      return
    }

    if (res.error || !res.data) {
      updateCampaignItem(item.id, { status: "failed", error: res.error || "Generation failed" })
      void persistCampaignItem(item, { status: "failed", error: res.error || "Generation failed" })
      return
    }

    const initialDebug = (res.data as { debug?: { traceId?: string } }).debug
    const appliedDuration = typeof res.data.durationSeconds === "number" ? res.data.durationSeconds : item.durationSeconds
    const resolvedPrompt = res.data.prompt || item.masterPrompt

    if (res.data.url && res.data.status === "completed") {
      const clip: SavedFastClip = {
        id: crypto.randomUUID(),
        taskId: res.data.taskId || null,
        url: res.data.url,
        subject: item.title,
        prompt: resolvedPrompt,
        aspectRatio: safeAspectRatio,
        variation,
        durationSeconds: appliedDuration,
        modelFamilyId: item.modelFamilyId,
        createdAt: new Date().toISOString(),
      }
      saveClip(clip)
      updateCampaignItem(item.id, { status: "completed", url: res.data.url, taskId: res.data.taskId || null, error: null })
      void persistCampaignItem(item, {
        status: "completed",
        url: res.data.url,
        taskId: res.data.taskId || null,
        error: null,
        masterPrompt: resolvedPrompt,
        durationSeconds: appliedDuration,
        generationModel: selectedModel,
      })
      return
    }

    if (!res.data.taskId) {
      updateCampaignItem(item.id, { status: "failed", error: "Provider did not return a task id" })
      void persistCampaignItem(item, { status: "failed", error: "Provider did not return a task id" })
      return
    }

    const processingUpdate: Partial<CampaignBatchItem> = {
      generationModel: selectedModel,
      status: "processing",
      taskId: res.data.taskId,
      traceId: initialDebug?.traceId || null,
      error: null,
      durationSeconds: appliedDuration,
      masterPrompt: resolvedPrompt,
    }
    updateCampaignItem(item.id, processingUpdate)
    void persistCampaignItem(item, processingUpdate)
  }

  const remainingAds = campaignItems.filter(item => item.status === "planned" || item.status === "failed")
  const remainingUnits = remainingAds.reduce((sum, item) => sum + fastTrackUnitsForDuration(item.durationSeconds), 0)
  /** Set by Visio for one batch it was asked to keep within a limit; cleared when the batch has started. */
  const campaignBudget = useRef<string | null>(null)
  const registerCampaignBudget = useCallback((node: HTMLSpanElement | null) => {
    if (node) ugcBudget.set(node, (id) => { campaignBudget.current = id })
  }, [])

  const handleGenerateCampaign = async () => {
    const planned = campaignItems.filter((item) => item.status === "planned" || item.status === "failed")
    if (planned.length === 0) {
      toast.message("No planned ads to generate")
      return
    }

    setIsGeneratingCampaign(true)
    try {
      for (const item of planned) {
        await startCampaignItemGeneration(item)
      }
      toast.success("Generating your ads")
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Couldn't generate the ads")
    } finally {
      campaignBudget.current = null
      setIsGeneratingCampaign(false)
    }
  }

  const handleRetryCampaignItem = async (item: CampaignBatchItem) => {
    setIsGeneratingCampaign(true)
    try {
      await startCampaignItemGeneration(item)
    } finally {
      setIsGeneratingCampaign(false)
    }
  }

  const handleCopyCampaignPrompt = async (item: CampaignBatchItem) => {
    try {
      const refs = campaignMode(campaignReferences) === "generic" ? null : campaignReferences
      // Copy the prompt plus the structured campaign settings (spec: Copy).
      const settings = {
        title: item.title, hook: item.hook, durationSeconds: item.durationSeconds, aspectRatio: item.aspectRatio,
        model: campaignModel ?? item.modelFamilyId, negativePrompt: item.negativePrompt,
        ...(item.productInteraction ? { productInteraction: item.productInteraction } : {}),
        ...(item.callToAction ? { callToAction: item.callToAction } : {}),
        ...(refs ? {
          style: refs.style, relationship: campaignMode(refs) === "character_product" ? refs.relationship : null,
          references: labelledCampaignReferences(refs).map(({ label, ref }) => ref.type === "character"
            ? { label, id: ref.id, name: ref.name, role: ref.role, locks: ref.locks }
            : { label, id: ref.id, name: ref.name, variant: ref.variant ?? null, locks: ref.locks }),
        } : {}),
      }
      await navigator.clipboard.writeText(`${item.masterPrompt}\n\n${JSON.stringify(settings, null, 2)}`)
      toast.success("Prompt and ad settings copied")
    } catch {
      toast.error("Failed to copy prompt")
    }
  }

  const handleStartEditPrompt = (item: CampaignBatchItem) => {
    setEditingCampaignItemId(item.id)
    setEditingPromptValue(item.masterPrompt)
  }

  const handleSaveEditPrompt = async (item: CampaignBatchItem) => {
    const trimmed = editingPromptValue.trim()
    if (!trimmed) {
      toast.error("Prompt cannot be empty")
      return
    }
    updateCampaignItem(item.id, { masterPrompt: trimmed })
    void persistCampaignItem(item, { masterPrompt: trimmed })
    setEditingCampaignItemId(null)
    setEditingPromptValue("")
    toast.success("Prompt updated")
  }

  const handleCancelEditPrompt = () => {
    setEditingCampaignItemId(null)
    setEditingPromptValue("")
  }

  const handleAddCampaignItemToStoryboard = (item: CampaignBatchItem) => {
    if (!item.url) {
      toast.error("Generate this ad first")
      return
    }
    if (needsBrandSafetyReview(item)) {
      toast.error("Review brand safety first", { id: "brand-safety", description: "Confirm there are no competitor logos or unapproved claims in this asset, then add it." })
      return
    }
    addToStoryboard({
      sourceClipId: item.taskId || item.id,
      url: item.url,
      subject: item.title,
      prompt: item.masterPrompt,
      durationSeconds: item.durationSeconds,
      modelFamilyId: item.modelFamilyId,
      campaignProvenance: provenanceFor(item),
    })
  }

  const handleAddCampaignToStoryboard = async () => {
    const finished = campaignItems.filter((item) => item.status === "completed" && item.url)
    const completed = finished.filter((item) => !needsBrandSafetyReview(item))
    const awaitingReview = finished.length - completed.length
    if (completed.length === 0) {
      toast.error(awaitingReview ? "Review brand safety first" : "No finished ads to add", awaitingReview ? { description: `${awaitingReview} asset${awaitingReview === 1 ? " needs" : "s need"} a brand-safety review before adding.` } : undefined)
      return
    }
    if (awaitingReview) toast.message(`${awaitingReview} asset${awaitingReview === 1 ? " was" : "s were"} skipped until reviewed for brand safety.`)

    setIsAddingCampaignToStoryboard(true)
    try {
      const additions: StoryboardItem[] = completed.map((item, index) => ({
        id: crypto.randomUUID(),
        sourceClipId: item.taskId || item.id,
        url: item.url || "",
        subject: item.title,
        prompt: item.masterPrompt,
        durationSeconds: item.durationSeconds,
        modelFamilyId: item.modelFamilyId,
        campaignProvenance: provenanceFor(item),
        sceneGroup: (["Scene A", "Scene B", "Scene C"] as const)[index % 3],
        note: item.hook,
        status: "ready",
        createdAt: new Date().toISOString(),
      }))
      const nextItems = normalizeStoryboardItems([...additions, ...storyboardItems])
      setStoryboardItems(nextItems)
      setActiveTab("storyboard")
      await persistStoryboardItems(nextItems, {
        successMessage: hasStoryboardDestination ? "Ads added to storyboard and synced" : "Ads added to storyboard",
      })
      if (!hasStoryboardDestination) {
        toast.success("Ads added to storyboard")
      }
    } finally {
      setIsAddingCampaignToStoryboard(false)
    }
  }

  // Saved ads stay under Recent ad sets, so a new set can start without losing them.
  const canStartNewCampaign = sessionRestored && Boolean(campaignId) && !isPlanningCampaign && !isGeneratingCampaign && !isCampaignReferenceBusy
    && !campaignItems.some((item) => item.status === "queued" || item.status === "processing")
  const startNewCampaign = () => {
    const before = { campaignId, campaignBrief, campaignAssetCount, campaignPlan, campaignItems, campaignEngineModel, campaignReferences, campaignSettings }
    setCampaignId(null); setCampaignAssetCount(1); setCampaignBrief(""); setCampaignPlan(null); setCampaignItems([]); setCampaignEngineModel(null)
    setCampaignReferences(EMPTY_CAMPAIGN_REFERENCES)
    return () => {
      setCampaignId(before.campaignId); setCampaignBrief(before.campaignBrief); setCampaignAssetCount(before.campaignAssetCount)
      setCampaignPlan(before.campaignPlan); setCampaignItems(before.campaignItems); setCampaignEngineModel(before.campaignEngineModel)
      setCampaignReferences(before.campaignReferences); setCampaignSettings(before.campaignSettings)
    }
  }

  const handleDeleteCampaign = async (id: string) => {
    const res = await deleteStudioAdCampaign(id)
    if (res.error) {
      toast.error(res.error)
      return
    }
    if (campaignId === id) {
      setCampaignId(null)
      setCampaignPlan(null)
      setCampaignItems([])
    }
    await loadCampaignHistory()
    toast.success("Ad set deleted")
  }

  useEffect(() => {
    if (!selectedProject) {
      setSelectedSceneId("")
      return
    }
    if (!selectedProject.scenes.find((scene) => scene.id === selectedSceneId)) {
      setSelectedSceneId(selectedProject.scenes[0]?.id || "")
    }
  }, [selectedProject, selectedSceneId])

  useEffect(() => {
    if (destinationMode !== "replace_shot" || !selectedSceneId) {
      setSceneShotOptions([])
      setReplaceShotId("")
      return
    }

    let cancelled = false

    const loadSceneShots = async () => {
      setIsSceneShotsLoading(true)
      try {
        const res = await getShots(selectedSceneId)
        if (cancelled) return
        if (res.error) {
          toast.error(res.error)
          setSceneShotOptions([])
          return
        }

        const options = (res.data || []).map((shot) => ({
          id: shot.id,
          name: shot.name,
        }))
        setSceneShotOptions(options)
        setReplaceShotId((current) => (options.some((shot) => shot.id === current) ? current : options[0]?.id || ""))
      } catch (error: unknown) {
        if (!cancelled) {
          toast.error(error instanceof Error ? error.message : "Failed to load scene shots")
          setSceneShotOptions([])
        }
      } finally {
        if (!cancelled) {
          setIsSceneShotsLoading(false)
        }
      }
    }

    void loadSceneShots()

    return () => {
      cancelled = true
    }
  }, [destinationMode, selectedSceneId])

  useEffect(() => {
    const activeItems = campaignItems.filter((item) => item.status === "processing" && item.taskId)
    if (activeItems.length === 0) return

    let cancelled = false
    let inFlight = false

    const pollCampaignItems = async () => {
      if (inFlight) return
      inFlight = true
      try {
        await Promise.all(
          activeItems.map(async (item) => {
            if (!item.taskId) return
            const res = await pollFastVideoStatus(item.taskId, item.traceId || undefined)
            if (cancelled) return

            if (res.error) {
              updateCampaignItem(item.id, { status: "failed", error: res.error })
              void persistCampaignItem(item, { status: "failed", error: res.error })
              return
            }

            const nextStatus = res.data?.status
            const nextUrl = res.data?.url || null

            if (nextStatus === "completed" && nextUrl) {
              const safeAspectRatio = FAST_VIDEO_ASPECT_RATIOS.includes(item.aspectRatio as FastVideoAspectRatio)
                ? (item.aspectRatio as FastVideoAspectRatio)
                : aspectRatio
              const clip: SavedFastClip = {
                id: crypto.randomUUID(),
                taskId: item.taskId,
                url: nextUrl,
                subject: item.title,
                prompt: item.masterPrompt,
                aspectRatio: safeAspectRatio,
                variation,
                durationSeconds: item.durationSeconds,
                modelFamilyId: item.modelFamilyId,
                createdAt: new Date().toISOString(),
              }
              saveClip(clip)
              updateCampaignItem(item.id, { status: "completed", url: nextUrl, error: null })
              void persistCampaignItem(item, { status: "completed", url: nextUrl, error: null })
            } else if (nextStatus === "failed") {
              updateCampaignItem(item.id, { status: "failed", error: res.data?.error || "Generation failed" })
              void persistCampaignItem(item, { status: "failed", error: res.data?.error || "Generation failed" })
            }
          })
        )
      } finally {
        inFlight = false
      }
    }

    void pollCampaignItems()
    const interval = window.setInterval(() => { void pollCampaignItems() }, 4000)

    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [aspectRatio, campaignItems, saveClip, variation])

  useEffect(() => {
    if (!taskId || (status !== "processing" && status !== "idle")) return

    let attempts = 0
    let inFlight = false
    // Fifteen minutes: Kie asks for at least 13 before giving up on a MAGI-2 clip.
    const maxAttempts = 225
    let interval = 0
    const pollGeneration = async () => {
      if (inFlight) return
      inFlight = true
      attempts += 1
      try {
        const res = await pollFastVideoStatus(taskId, traceId || undefined)
        if (res.error) {
          setStatus("failed")
          setStatusMessage(res.error)
          clearInterval(interval)
          return
        }

        const nextStatus = res.data?.status
        const nextUrl = res.data?.url || null
        const waitingForUrl = Boolean((res.data as { waitingForUrl?: boolean } | undefined)?.waitingForUrl)
        const providerMessage = (res.data as { message?: string } | undefined)?.message
        const pollDebug = (res.data as { debug?: { events?: FastVideoDebugEvent[] } } | undefined)?.debug?.events || []
        if (pollDebug.length > 0) {
          setDebugEvents((prev) => [...prev, ...pollDebug])
        }

        if (nextStatus === "completed" && nextUrl) {
          const snapshot = generationSnapshotRef.current
          if (!snapshot) {
            setStatus("failed")
            setStatusMessage("Generation state was lost before completion. Please run it again.")
            clearInterval(interval)
            return
          }
          setStatus("completed")
          setStatusMessage("Complete")
          setVideoUrl(nextUrl)
          setUseDirectVideoUrl(false)
          const completedClipId = crypto.randomUUID()
          saveClip({
            id: completedClipId,
            taskId,
            url: nextUrl,
            subject: snapshot.subject,
            prompt: snapshot.prompt,
            aspectRatio: snapshot.aspectRatio,
            variation: snapshot.variation,
            durationSeconds: snapshot.durationSeconds,
            modelFamilyId: snapshot.modelFamilyId,
            mediaReferences: snapshot.mediaReferences,
            shotFrames: snapshot.shotFrames ?? null,
            projectId: snapshot.projectId,
            createdAt: new Date().toISOString(),
          })
          void persistClipMedia(completedClipId, nextUrl)
          clearInterval(interval)
          toast.success("Fast video ready")
        } else if (nextStatus === "failed") {
          setStatus("failed")
          setStatusMessage(res.data?.error || "Generation failed")
          clearInterval(interval)
        } else if (attempts >= maxAttempts) {
          setStatus("failed")
          setStatusMessage("This one is taking longer than usual. Check My videos in a few minutes before making it again.")
          clearInterval(interval)
        } else {
          setStatus("processing")
          setStatusMessage(waitingForUrl ? (providerMessage || "Finalizing video file...") : `Sampling frames... (${attempts}/${maxAttempts})`)
        }
      } finally {
        inFlight = false
      }
    }

    void pollGeneration()
    interval = window.setInterval(() => { void pollGeneration() }, 4000)

    return () => window.clearInterval(interval)
  }, [taskId, status, traceId, persistClipMedia, saveClip])

  const downloadFilename = videoUrl
    ? (downloadName || buildMediaFilename({ base: subject || "fast-video", kind: "video", url: videoUrl }))
    : undefined
  const downloadHref = videoUrl && downloadFilename
    ? `/api/media/proxy?url=${encodeURIComponent(videoUrl)}&filename=${encodeURIComponent(downloadFilename)}`
    : "#"

  /** Phones get the native share sheet (TikTok, Instagram, WhatsApp…); elsewhere the link is copied. */
  const handleShareVideo = async () => {
    if (!videoUrl) return
    try {
      if (typeof navigator.share === "function") {
        const response = await fetch(downloadHref)
        const file = new File([await response.blob()], downloadFilename ?? "visiowave.mp4", { type: "video/mp4" })
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], title: "Made with Visiowave" })
          return
        }
        await navigator.share({ url: videoUrl, title: "Made with Visiowave" })
        return
      }
      await navigator.clipboard.writeText(videoUrl)
      toast.success("Video link copied")
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") toast.error("Couldn't share this video. Try Download instead.")
    }
  }

  const handleGenerate = async (previewOnly: boolean | unknown = false) => {
    previewOnly = previewOnly === true
    if (!subject.trim()) {
      toast.error("Describe your idea first, even one sentence works.")
      document.getElementById("fast-video-prompt")?.focus()
      return
    }
    // Longer than the model can read: the AI director condenses it, and the creator approves first.
    if (!previewOnly && promptBudget.overflow > 0 && !condenseApprovedRef.current) {
      if (isCondensing) return
      setIsCondensing(true)
      try {
        const reserve = promptBudget.used - subject.trim().length
        const response = await fetch("/api/prompt/condense", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: subject.trim(), model: budgetModel, reserve: Math.max(0, reserve), purpose: activeLipSyncId ? "lip-sync" : "video" }),
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || "Couldn't condense this brief.")
        setCondenseReview({ original: subject.trim(), prompt: body.prompt, from: body.from, to: body.to, target: body.target, kept: body.kept ?? [], dropped: body.dropped ?? [], structured: Boolean(body.structured) })
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn't condense this brief.", { id: "fast-video-condense", description: "We'll fit it automatically instead; tap Create video again to go ahead." })
        condenseApprovedRef.current = true
      } finally {
        setIsCondensing(false)
      }
      return
    }
    condenseApprovedRef.current = false
    if (isUploading || isFrameBusy || isReferenceSyncing || isGenerating || status === "processing") {
      toast.message("Wait for the current upload, analysis or generation to finish.")
      return
    }
    const generationReferences = buildGenerationReferences()
    const mentioned = [...new Set(subject.match(/@(?:image|video|audio)\d+/g) ?? [])]
    const unresolved = mentioned.filter((tag) => !generationReferences.some((ref) => ref.label === tag))
    if (unresolved.length) {
      const missing = unresolved.filter((tag) => !labelledReferences.some((ref) => ref.label === tag))
      toast.error(missing.length
        ? `${missing.join(", ")} ${missing.length === 1 ? "isn't" : "aren't"} in your references any more.`
        : `${unresolved.join(", ")} ${unresolved.length === 1 ? "isn't" : "aren't"} applied, so the model won't see ${unresolved.length === 1 ? "it" : "them"}.`, {
        id: "fast-video-mentions",
        description: missing.length ? "Remove the tag from your idea, or add the image again." : "Apply it in More options → Media references, or remove the tag.",
      })
      return
    }
    const referenceIssues = referenceCompatibility(generationReferences)
    if (referenceIssues.length) { toast.error(referenceIssues.join(" ")); return }
    if (referenceImageUrl && generationReferences.some((ref) => ref.target === "provider")) { toast.error("Remove the legacy starting image before using another direct image."); return }
    // Never block on length: the server applies this same fit; tell the user what it condensed.
    const generationFrames = hasShotFrames(shotFrames) ? structuredClone(shotFrames) : null
    const frameProblems = frameIssues(generationFrames, modelFamilyId)
    if (frameProblems.length) { toast.error(frameProblems.join(" "), { id: "fast-video-generate" }); return }
    if (generationFrames?.start && referenceImageUrl) { toast.error("Remove the legacy starting image; your Start Frame now sets the opening image.", { id: "fast-video-generate" }); return }
    // Shown only once the job is accepted, so a refused request never claims it was fitted.
    const fitSubject = continuityClause ? `${subject.trim()}, ${continuityClause}` : subject.trim()
    const promptFit = fitReferencePrompt(generationFrames ? `${frameDirective(generationFrames)}. ${fitSubject}` : fitSubject, generationReferences)

    const storyboardTargetId = previewOnly ? null : storyboardTargetRef.current
    if (!previewOnly) {
      storyboardTargetRef.current = null
      setGeneratingStoryboardId(storyboardTargetId)
    }
    // On a phone the preview sits below the form; bring it into view so progress is visible.
    const preview = document.getElementById("create-preview")
    if (preview && preview.getBoundingClientRect().top > window.innerHeight * 0.6) {
      preview.scrollIntoView({ behavior: "smooth", block: "start" })
    }

    setIsGenerating(true)
    if (!previewOnly) {
    setStatus("processing")
    setStatusMessage(subject.trim().length > promptBudgetFor(resolveKieVideoModelByFamily({ familyId: modelFamilyId, useImageToVideo: false })) ? "Fitting your long idea to the model…" : "Sending to the studio…")
    setVideoUrl(null)
    setUseDirectVideoUrl(false)
    setTaskId(null)
    setTraceId(null)
    setDebugEvents([])
    setActiveSavedClipId(null)
    }

    const selectedModel = resolveKieVideoModelByFamily({
      familyId: modelFamilyId,
      useImageToVideo: Boolean(referenceImageUrl) || Boolean(generationFrames?.start) || generationReferences.some((ref) => ref.target === "provider"),
    })

    const subjectWithContinuity = continuityClause
      ? `${subject.trim()}, ${continuityClause}`
      : subject.trim()

    if (!previewOnly) generationSnapshotRef.current = {
      storyboardTargetId,
      mediaReferences: generationReferences,
      shotFrames: generationFrames,
      projectId: selectedProjectId || null,
      subject: subject.trim(),
      prompt: subjectWithContinuity,
      aspectRatio,
      variation,
      durationSeconds,
      modelFamilyId,
    }

    try {
      // Lip-sync: cut the applied audio to its trim window and send the real waveform.
      const lipSyncRef = activeLipSyncId ? generationReferences.find((ref) => ref.id === activeLipSyncId && ref.mediaType === "audio") : undefined
      let lipSync: { audio_path?: string; audio_reference_id: string } | null = null
      if (lipSyncRef && previewOnly) lipSync = { audio_reference_id: lipSyncRef.id }
      if (lipSyncRef && !previewOnly) {
        setStatusMessage("Preparing your audio for lip-sync...")
        const prepared = await prepareLipSyncAudio(lipSyncRef)
        lipSync = { audio_path: prepared.audioPath, audio_reference_id: lipSyncRef.id }
      }
      const request: import("@/core/validation/fast-video").FastVideoRequest = {
        request_type: "fast_video",
        project_id: selectedProjectId || null,
        scene_id: selectedSceneId || null,
        prompt_inputs: {
          text_subject: subjectWithContinuity,
          style_preset_id: stylePresetId || null,
          motion_preset_id: motionPresetId || null,
          lighting_preset_id: lightingPresetId || null,
          aspect_ratio: aspectRatio,
          reference_image: referenceImageUrl || null,
          media_references: generationReferences,
          ...(generationFrames ? { shot_frames: generationFrames } : {}),
          variation_setting: variation,
        },
        settings: {
          duration_seconds: durationSeconds,
          model: selectedModel,
          save_to_gallery: true,
          ...(lipSync ? { lip_sync: lipSync } : {}),
        },
      }
      const res = await generateFastVideo(request, previewOnly === true)

      if (res.data?.status === "preview") {
        setRequestPreview({ prompt: res.data.prompt, model: res.data.model, referenceDelivery: res.data.referenceDelivery })
        return
      }
      if (res.error || !res.data) {
        setStatus("failed")
        setStatusMessage(res.error || "Generation failed")
        toast.error(res.error || "Generation failed", { id: "fast-video-generate" })
        if (!previewOnly) announceVideoSubmitted({ ok: false, error: res.error || "Generation failed" })
        return
      }
      if (promptFit.notes.length) {
        toast.message("Fitted to the video model's prompt limit", { id: "fast-video-fit", description: promptFit.notes.join(" ") })
      }
      // Request summary: exactly how each applied reference reached the model.
      const sent = (res.data as { referenceDelivery?: { label: string; as: string }[] }).referenceDelivery ?? []
      if (sent.length) {
        const group = (as: string) => sent.filter((item) => item.as === as).map((item) => item.label)
        const parts = [
          group("start-frame").length ? `Start frame: ${group("start-frame").join(", ")}` : "",
          group("image").length ? `Sent as images: ${group("image").join(", ")}` : "",
          group("video").length ? `Sent as video: ${group("video").join(", ")}` : "",
          group("text").length ? `Text only: ${group("text").join(", ")}` : "",
          group("waveform").length ? `Lip-synced to: ${group("waveform").join(", ")}` : "",
          group("not-used").length ? `Not used after fitting: ${group("not-used").join(", ")}` : "",
        ].filter(Boolean)
        toast.message(`Sent to ${activeModelFamily.label}`, { id: "fast-video-delivery", description: parts.join(" · ") })
      }

      const appliedDuration =
        typeof res.data.durationSeconds === "number" ? res.data.durationSeconds : durationSeconds
      const resolvedPrompt = res.data.prompt || subjectWithContinuity

      generationSnapshotRef.current = {
        request,
        delivery: res.data.referenceDelivery,
        storyboardTargetId,
        mediaReferences: generationReferences,
        shotFrames: generationFrames,
        projectId: selectedProjectId || null,
        subject: subject.trim(),
        prompt: resolvedPrompt,
        aspectRatio,
        variation,
        durationSeconds: appliedDuration,
        modelFamilyId,
      }

      setFinalPrompt(resolvedPrompt)
      if (appliedDuration !== durationSeconds) {
        setDurationSeconds(appliedDuration)
        toast.message(`Model adjusted duration to ${appliedDuration}s for compatibility.`)
      }
      const initialDebug = (res.data as { debug?: { traceId?: string; events?: FastVideoDebugEvent[] } }).debug
      if (initialDebug?.traceId) {
        setTraceId(initialDebug.traceId)
      }
      if (initialDebug?.events?.length) {
        setDebugEvents(initialDebug.events)
      }

      if (res.data.url && res.data.status === "completed") {
        setVideoUrl(res.data.url)
        setUseDirectVideoUrl(false)
        setStatus("completed")
        setStatusMessage("Complete")
        const completedClipId = crypto.randomUUID()
        saveClip({
          id: completedClipId,
          mediaReferences: generationReferences,
          shotFrames: generationFrames,
          projectId: selectedProjectId || null,
          taskId: res.data.taskId || null,
          url: res.data.url,
          subject: subject.trim(),
          prompt: resolvedPrompt,
          aspectRatio,
          variation,
          durationSeconds: appliedDuration,
          modelFamilyId,
          createdAt: new Date().toISOString(),
        })
        void persistClipMedia(completedClipId, res.data.url)
        announceVideoSubmitted({ ok: true, taskId: res.data.taskId || "" })
        toast.success("Fast video ready")
        return
      }

      if (!res.data.taskId) {
        setStatus("failed")
        setStatusMessage("Provider did not return a task id. Please try another model or prompt.")
        toast.error("Generation did not start. No task id from provider.")
        announceVideoSubmitted({ ok: false, error: "The video service didn't start this one. Try again." })
        return
      }

      setTaskId(res.data.taskId)
      setStatus("processing")
      setStatusMessage("Sampling frames...")
      announceVideoSubmitted({ ok: true, taskId: res.data.taskId })
      toast.success("Fast video generation started", res.data.background ? { description: "You can leave this page. It will be in My videos when it's ready." } : undefined)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Generation failed"
      setStatus("failed")
      setStatusMessage(message)
      toast.error(message)
      if (!previewOnly) announceVideoSubmitted({ ok: false, error: message })
    } finally {
      setIsGenerating(false)
    }
  }

  const deliverOutputToDestination = async ({
    payload,
    shouldRedirect,
    successMessage,
  }: {
    payload: {
      subject: string
      finalPrompt: string
      outputUrl: string
      aspectRatio: string
      durationSeconds: number
      variationSetting: FastVideoVariation
    }
    shouldRedirect?: boolean
    successMessage: string
  }) => {
    if (!payload.outputUrl) {
      toast.error("Generate a video first")
      return false
    }
    if (!selectedProjectId) {
      toast.error("Select a project")
      return false
    }
    if (destinationMode !== "create_scene" && !selectedSceneId) {
      toast.error("Select a destination scene")
      return false
    }
    if (destinationMode === "create_scene" && !newSceneName.trim()) {
      toast.error("Add a name for the new scene")
      return false
    }
    if (destinationMode === "replace_shot" && !replaceShotId) {
      toast.error("Select a shot to replace")
      return false
    }

    setIsRoutingOutput(true)
    try {
      const res = await routeFastVideoToScene({
        mode: destinationMode,
        projectId: selectedProjectId,
        sceneId: destinationMode === "create_scene" ? null : selectedSceneId,
        targetShotId: destinationMode === "replace_shot" ? replaceShotId : null,
        newSceneName: destinationMode === "create_scene" ? newSceneName.trim() : null,
        subject: payload.subject,
        finalPrompt: payload.finalPrompt,
        outputUrl: payload.outputUrl,
        aspectRatio: payload.aspectRatio,
        durationSeconds: payload.durationSeconds,
        stylePresetId: stylePresetId || null,
        motionPresetId: motionPresetId || null,
        lightingPresetId: lightingPresetId || null,
        variationSetting: payload.variationSetting,
        name: `Quick video: ${payload.subject.slice(0, 30)}`,
        mediaReferences: savedClips.find((clip) => clip.url === payload.outputUrl)?.mediaReferences
          || (payload.outputUrl === videoUrl ? generationSnapshotRef.current?.mediaReferences : undefined),
      })

      if (res.error || !res.data) {
        toast.error(res.error || "Failed to promote")
        return false
      }

      if (continuityEnabled && res.data.shotId) {
        void saveContinuity(res.data.shotId, continuityLocks, continuityValuesForStorage(continuityLocks, continuityValues, continuitySources, labelledReferences))
      }

      toast.success(successMessage)
      if (shouldRedirect) {
        router.push(`/dashboard/projects/${res.data.projectId}/scenes/${res.data.sceneId}`)
      }
      return true
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to route output")
      return false
    } finally {
      setIsRoutingOutput(false)
    }
  }

  const handlePromote = async () => {
    setIsPromoting(true)
    try {
      await deliverOutputToDestination({
        payload: {
          subject,
          finalPrompt: finalPrompt || subject,
          outputUrl: videoUrl || "",
          aspectRatio,
          durationSeconds,
          variationSetting: variation,
        },
        shouldRedirect: true,
        successMessage:
          destinationMode === "append"
            ? "Added to storyboard scene"
            : destinationMode === "create_scene"
              ? "Created a new scene and added the shot"
              : "Replaced the selected shot",
      })
    } finally {
      setIsPromoting(false)
    }
  }

  const handleSaveOutput = async () => {
    if (!videoUrl) {
      toast.error("Generate a video first")
      return
    }

    saveClip({
      id: crypto.randomUUID(),
      mediaReferences: savedClips.find((clip) => clip.url === videoUrl)?.mediaReferences || generationSnapshotRef.current?.mediaReferences,
      projectId: generationSnapshotRef.current?.projectId,
      taskId,
      url: videoUrl,
      subject: subject.trim(),
      prompt: finalPrompt || subject.trim(),
      aspectRatio,
      variation,
      durationSeconds,
      modelFamilyId,
      createdAt: new Date().toISOString(),
    })

    if (!selectedProjectId || (destinationMode !== "create_scene" && !selectedSceneId)) {
      toast.success("Saved output locally")
      return
    }

    setIsSavingOutput(true)
    try {
      await deliverOutputToDestination({
        payload: {
          subject,
          finalPrompt: finalPrompt || subject,
          outputUrl: videoUrl,
          aspectRatio,
          durationSeconds,
          variationSetting: variation,
        },
        successMessage:
          destinationMode === "append"
            ? "Saved to selected scene and gallery"
            : destinationMode === "create_scene"
              ? "Saved to a new scene and gallery"
              : "Saved by replacing the selected shot",
      })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to save output")
    } finally {
      setIsSavingOutput(false)
    }
  }

  const handleClearSession = () => {
    setStatus("idle")
    setStatusMessage("Ready")
    setTaskId(null)
    setTraceId(null)
    setVideoUrl(null)
    setUseDirectVideoUrl(false)
    setDebugEvents([])
    setFinalPrompt("")
    generationSnapshotRef.current = null
  }

  // Explicit studio links take precedence over the last open tab. Leave
  // unrelated drafts, references and pending generations mounted.
  useEffect(() => {
    if (!sessionRestored || !requestedCreateTab(requestedMode)) return
    // Consume a shortcut once, after draft recovery. Later tab changes must survive reloads.
    const frame = requestAnimationFrame(() => {
      const shortcut = consumeCreateShortcut(window.location.href, requestedMode)
      if (!shortcut) return
      setActiveTab(shortcut.tab)
      window.history.replaceState(null, "", shortcut.href)
    })
    return () => cancelAnimationFrame(frame)
  }, [requestedMode, sessionRestored, setActiveTab])

  // Prompt handed over from Home, or from Scene Builder ("Make video in Fast Track").
  useEffect(() => {
    if (!sessionRestored) return
    const prompt = takeIdea(FAST_TRACK_HANDOFF_KEY)
    if (!prompt) return
    setActiveTab("builder")
    setSubject(current => joinBrief(current, prompt))
    toast.success("Your idea is ready", { id: "fast-track-handoff", description: "Review your draft before generating." })
  }, [sessionRestored, setActiveTab])

  const handleGenerateRef = useRef(handleGenerate)
  useEffect(() => { handleGenerateRef.current = handleGenerate })
  // After the creator approves a condensed prompt, generate once that new prompt has rendered.
  useEffect(() => {
    if (generateAfterCondense) void handleGenerateRef.current()
  }, [generateAfterCondense])
  // "Animate this image": generate once the image is the Start Frame.
  useEffect(() => {
    if (generateAfterStill) void handleGenerateRef.current()
  }, [generateAfterStill])
  // "Generate shot" on a storyboard card loads the builder first; generate once that state has rendered.
  useEffect(() => {
    if (!storyboardGenerateRequest) return
    void handleGenerateRef.current().finally(() => { storyboardTargetRef.current = null })
  }, [storyboardGenerateRequest])

  // A generation started from a storyboard card lands back on that card.
  useEffect(() => {
    const snapshot = generationSnapshotRef.current
    const target = snapshot?.storyboardTargetId
    if (!snapshot || !target) return
    if (status === "completed" && videoUrl) {
      snapshot.storyboardTargetId = null
      setGeneratingStoryboardId(null)
      const nextItems = normalizeStoryboardItems(storyboardItems.map((item) => item.id === target ? {
        ...item,
        url: videoUrl,
        sourceClipId: taskId ?? item.sourceClipId,
        prompt: snapshot.prompt,
        subject: item.subject === "New shot" || item.subject === "Next shot" ? ((item.direction || "").trim() || snapshot.subject).slice(0, 60) : item.subject,
        durationSeconds: snapshot.durationSeconds,
        modelFamilyId: snapshot.modelFamilyId,
        mediaReferences: snapshot.mediaReferences ?? item.mediaReferences,
        review: "review" as const,
        status: "ready" as const,
        driftReview: null,
        endFrame: null,
        approvedTakeId: null,
      } : item))
      setStoryboardItems(nextItems)
      void persistStoryboardItems(nextItems, { suppressSuccess: true })
      toast.success("Shot ready for review", { id: "storyboard-shot", action: { label: "Open storyboard", onClick: () => setActiveTab("storyboard") } })
    } else if (status === "failed") {
      snapshot.storyboardTargetId = null
      setGeneratingStoryboardId(null)
      const nextItems = storyboardItems.map((item) => item.id === target ? { ...item, review: "failed" as const } : item)
      setStoryboardItems(nextItems)
      void persistStoryboardItems(nextItems, { suppressSuccess: true })
    }
    // Runs on generation status changes only; the card list is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, videoUrl])

  // Async card actions (uploads, frame capture, enhancement) patch the latest list, not the one they started with.
  const storyboardItemsRef = useRef(storyboardItems)
  useEffect(() => { storyboardItemsRef.current = storyboardItems }, [storyboardItems])
  const patchStoryboardItem = (id: string, patch: Partial<StoryboardItem>, persist = true) => {
    const nextItems = normalizeStoryboardItems(storyboardItemsRef.current.map((item) => (item.id === id ? { ...item, ...patch } : item)))
    storyboardItemsRef.current = nextItems
    setStoryboardItems(nextItems)
    if (persist) void persistStoryboardItems(nextItems, { suppressSuccess: true })
    return nextItems
  }

  const handleNewStoryboardShot = () => {
    const last = storyboardItems[storyboardItems.length - 1]
    const item: StoryboardItem = {
      id: crypto.randomUUID(),
      sourceClipId: null,
      url: "",
      subject: "New shot",
      prompt: "",
      direction: "",
      durationSeconds,
      modelFamilyId,
      sceneGroup: last?.sceneGroup ?? "Scene A",
      note: "",
      status: "draft",
      review: "draft",
      createdAt: new Date().toISOString(),
      mediaReferences: structuredClone(labelledReferences.filter((ref) => ref.applied)),
      startFrame: shotFrames.start ?? null,
      endFrame: null,
      previousItemId: null,
    }
    const nextItems = normalizeStoryboardItems([...storyboardItems, item])
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, { suppressSuccess: true })
  }

  const handleGenerateStoryboardShot = async (item: StoryboardItem, skipCharacterCheck = false) => {
    const direction = (item.direction || "").trim() || item.prompt.trim()
    if (!direction) { toast.error("Describe what happens in this shot first.", { id: "storyboard-shot" }); return }
    if (!skipCharacterCheck && needsCharacter(direction, item.mediaReferences)) {
      toast("Who should appear in this shot?", {
        id: "storyboard-shot",
        description: "Drop a character image on the card to keep them the same from shot to shot.",
        action: { label: "Generate anyway", onClick: () => void handleGenerateStoryboardShot(item, true) },
      })
      return
    }
    if (isGenerating || status === "processing") { toast.message("Wait for the current generation to finish.", { id: "storyboard-shot" }); return }
    const previous = item.previousItemId ? storyboardItems.find((entry) => entry.id === item.previousItemId) : undefined
    let prompt = generationPrompt(item)
    if (needsEnhancement(item)) {
      // A short direction becomes a full, consistent prompt. Any failure falls back to the creator's words.
      toast.loading("Polishing your direction…", { id: "storyboard-shot" })
      try {
        const response = await fetch("/api/storyboard/enhance-direction", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            direction,
            durationSeconds: item.durationSeconds,
            startsFromPreviousShot: Boolean(item.startFrame && item.previousItemId),
            references: (item.mediaReferences || []).filter((ref) => ref.applied).map((ref) => ({ role: ref.role, name: ref.name.slice(0, 180), guidance: ref.analysis?.guidance })),
            previous: previous ? { direction: (previous.direction || "").slice(0, 1200), prompt: (previous.enhancedPrompt || previous.prompt || "").slice(0, 4000) } : null,
          }),
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || typeof body.prompt !== "string") throw new Error(body.error || "Enhancement failed")
        prompt = body.prompt
        patchStoryboardItem(item.id, { enhancedPrompt: body.prompt, enhancedFrom: direction })
      } catch {
        toast.message("Using your direction as written", { id: "storyboard-shot" })
      }
    }
    restoreReferences(item.mediaReferences || [])
    setShotFrames({ start: item.startFrame ?? null, end: null, transitionDirection: "" })
    setSubject(prompt)
    setDurationSeconds(item.durationSeconds)
    if (item.modelFamilyId) setModelChoice(item.modelFamilyId)
    // A continued shot also inherits the previous shot's wardrobe / location continuity locks.
    if (previous?.sourceClipId) {
      const continuity = await loadContinuity(previous.sourceClipId)
      if (continuity) {
        setContinuityEnabled(true)
        setContinuityLocks(continuity.locks)
        setContinuityValues(continuity.values)
        // Stored values already describe any reference a lock used; this shot's panel picks its own images.
        setContinuitySources(EMPTY_CONTINUITY_SOURCES)
      }
    }
    storyboardTargetRef.current = item.id
    setStoryboardGenerateRequest((n) => n + 1)
    toast.message(`Generating Shot ${storyboardItems.indexOf(item) + 1}`, { id: "storyboard-shot", description: "It comes back to this card when it's ready." })
  }

  const handleApproveStoryboardShot = async (item: StoryboardItem) => {
    if (!item.url) return
    setApprovingStoryboardId(item.id)
    try {
      // The approved take's last frame becomes the next shot's starting image.
      const { blob, timestampMs } = await captureVideoFrame(`/api/media/proxy?url=${encodeURIComponent(item.url)}`, "end")
      const assetPath = await uploadFrameImage(blob)
      patchStoryboardItem(item.id, {
        review: "approved",
        endFrame: {
          id: crypto.randomUUID(), assetPath, name: `${item.subject.slice(0, 150) || "Shot"} end.jpg`,
          sourceType: "capture", sourceShotId: item.id, sourceTimestampMs: timestampMs,
          sourceLabel: item.subject.slice(0, 120), influence: "medium",
        },
      })
      toast.success("Take approved", { id: "storyboard-shot", description: "Its last frame is saved. Continue to the next shot when you're ready." })
    } catch (error) {
      toast.error(error instanceof Error ? `Couldn't save the end frame: ${error.message}` : "Couldn't save the end frame.", { id: "storyboard-shot" })
    } finally {
      setApprovingStoryboardId(null)
    }
  }

  const handleContinueStoryboardShot = (item: StoryboardItem) => {
    const result = continueFromShot(item, { itemId: crypto.randomUUID(), frameId: crypto.randomUUID() }, new Date().toISOString())
    if (!result.ok) { toast.error(result.reason, { id: "storyboard-shot" }); return }
    const nextItems = normalizeStoryboardItems(insertAfter(storyboardItems, item.id, result.item))
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, { suppressSuccess: true })
    toast.success(`Shot ${nextItems.findIndex((entry) => entry.id === result.item.id) + 1} starts where this one ends`, { id: "storyboard-shot", description: "Write what happens next, then generate." })
  }

  const handleAddStoryboardReferenceFiles = async (item: StoryboardItem, files: File[]) => {
    const candidates = files.filter((file) => file.type.startsWith("image/") || /\.(heic|heif|avif)$/i.test(file.name))
    if (!candidates.length) { toast.error("Drop photos (JPG, PNG, WebP or HEIC).", { id: "storyboard-refs" }); return }
    const images: File[] = []
    for (const file of candidates) {
      try { images.push(await normalizeReferenceImage(file)) } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Couldn't use that image.", { id: "storyboard-refs" }) }
    }
    if (!images.length) return
    const existing = item.mediaReferences || []
    const room = MAX_REFERENCES - existing.length
    if (room <= 0) { toast.error(`A shot can use up to ${MAX_REFERENCES} references.`, { id: "storyboard-refs" }); return }
    if (images.length > room) toast.message(`Only ${room} more image${room === 1 ? "" : "s"} fit on this shot.`, { id: "storyboard-refs" })
    setAddingReferencesStoryboardId(item.id)
    const added: MediaReference[] = []
    try {
      for (const file of images.slice(0, room)) {
        const assetPath = await uploadFrameImage(file)
        let classification: { role: string; label: string; description: string } | null = null
        try {
          const response = await fetch("/api/storyboard/classify-reference", {
            method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(50_000),
            body: JSON.stringify({ assetPath, fileName: file.name.slice(0, 180) }),
          })
          const body = await response.json().catch(() => ({}))
          classification = response.ok ? referenceClassificationSchema.safeParse(body.classification).data ?? null : null
        } catch { classification = null }
        // One direct image at most, and none when the shot already opens on a start frame.
        const providerTaken = Boolean(item.startFrame) || [...existing, ...added].some((ref) => ref.applied && ref.target === "provider")
        const role = classification?.role ?? "character"
        added.push({
          id: crypto.randomUUID(), assetPath, name: (classification?.label || file.name.replace(/\.[a-z0-9]+$/i, "")).slice(0, 180) || "Reference",
          mediaType: "image", role, priority: "primary", influence: "high", scope: "shot", projectId: null, sceneId: null,
          locked: role === "character" || role === "product" || role === "wardrobe", target: !providerTaken && (role === "character" || role === "product") ? "provider" : "director",
          applied: true, trimStart: 0, volume: 1,
          ...(classification
            ? { analysis: { guidance: classification.description, observations: [], warnings: [], limitations: "Tagged automatically when added to the storyboard.", transcript: null } }
            : { analysisUnavailable: true }),
        })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add that image.", { id: "storyboard-refs" })
    } finally {
      setAddingReferencesStoryboardId(null)
    }
    if (!added.length) return
    const latest = storyboardItemsRef.current.find((entry) => entry.id === item.id) ?? item
    // New references change what the shot should look like, so the full prompt is rebuilt.
    patchStoryboardItem(item.id, { mediaReferences: [...(latest.mediaReferences || []), ...added], enhancedFrom: null })
    toast.success(added.map((ref) => `${ref.name} (${ref.role})`).join(", ") + " added", { id: "storyboard-refs", description: "Tap a chip to change its role or lock." })
  }

  // Shot-level by default; "later" deliberately applies the change to later shots using the same image.
  const updateStoryboardReference = (item: StoryboardItem, referenceId: string, scope: "this" | "later", change: "toggle-lock" | "remove") => {
    const target = (item.mediaReferences || []).find((ref) => ref.id === referenceId)
    if (!target) return
    const nextLocked = !target.locked
    const affected = new Set([item.id, ...(scope === "later" ? laterShotsUsing(storyboardItemsRef.current, item.id, target.assetPath) : [])])
    const nextItems = normalizeStoryboardItems(storyboardItemsRef.current.map((entry) => {
      if (!affected.has(entry.id)) return entry
      const refs = entry.mediaReferences || []
      const mediaReferences = change === "remove"
        ? refs.filter((ref) => ref.assetPath !== target.assetPath)
        : refs.map((ref) => (ref.assetPath === target.assetPath ? { ...ref, locked: nextLocked } : ref))
      // References changed, so the full prompt is rebuilt on the next generate.
      return { ...entry, mediaReferences, enhancedFrom: null }
    }))
    storyboardItemsRef.current = nextItems
    setStoryboardItems(nextItems)
    void persistStoryboardItems(nextItems, { suppressSuccess: true })
    if (affected.size > 1) toast.success(`Updated ${affected.size} shots`, { id: "storyboard-refs" })
  }

  const handleStartNewSceneFromShot = (item: StoryboardItem) => {
    const order = ["Scene A", "Scene B", "Scene C"] as const
    const nextGroup = order[Math.min(order.indexOf(item.sceneGroup) + 1, order.length - 1)]
    patchStoryboardItem(item.id, { startFrame: null, previousItemId: null, sceneGroup: nextGroup })
    toast.message(`Moved to ${nextGroup} with a fresh start`, { id: "storyboard-shot" })
  }

  const handleSelectTake = (take: TakeItem) => {
    setActiveTakeId(take.id)
    if (take.outputUrl) {
      setVideoUrl(take.outputUrl)
      setUseDirectVideoUrl(false)
      setFinalPrompt(take.compiledPrompt || take.prompt)
      setStatus("completed")
      setStatusMessage("Loaded take " + take.takeNumber)
      restoreReferences(take.mediaReferences || [])
      generationSnapshotRef.current = {
        subject: take.prompt, prompt: take.compiledPrompt || take.prompt, aspectRatio,
        variation, durationSeconds: take.durationSeconds || 5, modelFamilyId,
        mediaReferences: take.mediaReferences || [],
      }
    }
  }

  const handleApproveTake = (takeId: string) => {
    setApprovedTakeId(takeId)
    toast.success("Take approved")
  }

  const handleDeleteTake = (takeId: string) => {
    setTakes((prev) => prev.filter((t) => t.id !== takeId))
    if (activeTakeId === takeId) {
      setActiveTakeId(null)
    }
    if (approvedTakeId === takeId) {
      setApprovedTakeId(null)
    }
    toast.success("Take removed")
  }

  const handleRetryAsTake = () => {
    toast.message("Generating with current settings", { description: "This uses the prompt and references currently shown in the editor." })
    void handleGenerate()
  }

  const retrySavedTake = async (take: TakeItem) => {
    const snapshot = take.snapshot
    if (!snapshot?.request || isGenerating || status === "processing") return
    setIsGenerating(true)
    try {
      const res = await generateFastVideo(structuredClone(snapshot.request))
      if (res.error || !res.data) throw new Error(res.error || "Could not start this take.")
      generationSnapshotRef.current = { ...structuredClone(snapshot), prompt: res.data.prompt, delivery: res.data.referenceDelivery }
      setFinalPrompt(res.data.prompt)
      setTaskId(res.data.taskId)
      setVideoUrl(res.data.url)
      setStatus(res.data.url ? "completed" : "processing")
      setStatusMessage(res.data.url ? "Complete" : "Generating with saved settings")
      if (res.data.url) saveClip({ ...snapshot, id: crypto.randomUUID(), taskId: res.data.taskId, url: res.data.url, prompt: res.data.prompt, createdAt: new Date().toISOString() })
      toast.success("Started with this take's saved settings")
    } catch (error) { toast.error(error instanceof Error ? error.message : "Retry failed") }
    finally { setIsGenerating(false) }
  }

  const handleClearAllClips = () => {
    setSavedClips([])
    setActiveSavedClipId(null)
    toast.success("Saved clips cleared")
  }

  const handleDeleteClip = (id: string) => {
    setSavedClips((prev) => prev.filter((clip) => clip.id !== id))
    setActiveSavedClipId((prev) => (prev === id ? null : prev))
  }

  const handleApplyAdToFastTrack = ({
    packet,
    outputType,
    promptOverride,
  }: {
    packet: { masterPrompt: string }
    providerTarget: "openai" | "runway" | "kie"
    outputType: "image" | "video"
    promptOverride?: string
  }) => {
    // The main button follows the Assistant Director: an image prompt gets "Generate image".
    setCreateKind(outputType)
    setSubject(promptOverride || packet.masterPrompt)
    toast.success(`Your idea has been rewritten. Check it, then tap ${outputType === "image" ? "Generate still" : "Create video"}.`)
  }

  const handleGenerateImage = () => {
    const idea = subject.trim()
    if (idea.length < 2) { toast.error("Write your idea first."); return }
    const style = STYLE_PRESETS.find((preset) => preset.id === stylePresetId)
    setAnimatedStillUrl(null)
    void quickImage.start({ prompt: style ? `${idea}. ${style.styleTokens}` : idea, aspectRatio, provider: adProvider })
    requestAnimationFrame(() => document.getElementById("quick-image")?.scrollIntoView({ behavior: "smooth", block: "nearest" }))
  }

  // The still becomes the clip's Start Frame (copied into the creator's private references), then the video starts.
  const animateStill = async (url: string) => {
    setAnimatingStill(true)
    try {
      const assetPath = await uploadFrameImage(await fetchImageBlob(url))
      setShotFrames((frames) => ({
        ...frames,
        start: { id: crypto.randomUUID(), assetPath, name: "Generated image.jpg", sourceType: "upload", sourceShotId: null, sourceTimestampMs: null, sourceLabel: "Generated image", influence: "high" },
      }))
      // Stay in the 4 steps: this is step 4, not a switch to straight-to-video.
      setAnimatedStillUrl(url)
      setGenerateAfterStill((n) => n + 1)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't use that image. Try again.")
    } finally {
      setAnimatingStill(false)
    }
  }

  const flow = quickFlowStep({
    stillPhase: quickImage.state.phase,
    animated: quickImage.state.phase === "ready" && animatedStillUrl === quickImage.state.url,
    videoStatus: status,
  })

  const renderStatusText = () => {
    if (status === "processing") return statusMessage
    if (status === "failed") return "Didn't work, try again"
    if (status === "completed") return "Video ready"
    return "Waiting for your idea"
  }

  const togglePlayback = () => {
    const node = videoRef.current
    if (!node) return
    if (node.paused) {
      void node.play().catch(() => null)
    } else {
      node.pause()
    }
  }

  const toggleMute = () => {
    const node = videoRef.current
    if (!node) return
    node.muted = !node.muted
    setIsMuted(node.muted)
  }

  const handleVolumeChange = (nextVolume: number) => {
    const node = videoRef.current
    setVolume(nextVolume)
    if (!node) return
    node.volume = nextVolume
    if (nextVolume > 0 && node.muted) {
      node.muted = false
      setIsMuted(false)
    }
  }

  const toggleFullscreen = () => {
    const node = videoRef.current
    if (!node) return
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => null)
      return
    }
    void node.requestFullscreen?.().catch(() => null)
  }

  const setupCardClass =
    "workspace-setup-panel h-fit min-w-0"
  const sectionClass = "workspace-control-section space-y-4"
  const optionBaseClass =
    "workspace-option h-11 rounded-xl px-4 text-xs font-medium tracking-wide transition-all duration-200 cursor-pointer"
  const optionClass = (active: boolean) =>
    `${optionBaseClass} ${
      active
        ? "border border-gold-300/40 bg-gold-400/12 text-gold-100 shadow-[inset_0_1px_0_color-mix(in_srgb,var(--gold-400)_15%,transparent),0_8px_24px_-10px_color-mix(in_srgb,var(--gold-400)_25%,transparent)] ring-1 ring-gold-400/20"
        : "border border-line bg-white/[0.04] text-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] hover:border-gold-400/20 hover:bg-white/[0.07] hover:text-white/80"
    }`
  const subtlePanelClass = "rounded-xl border border-white/[0.06] bg-white/[0.02] p-4"

  return (
    <div className="workspace-workbench space-y-6">
      <Dialog open={Boolean(condenseReview)} onOpenChange={(open) => { if (!open) setCondenseReview(null) }}>
        <DialogContent className="max-h-[88vh] overflow-y-auto border-gold-400/[0.16] bg-obsidian-900 text-white sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>Your idea, ready for {activeLipSyncId ? "Kling AI Avatar" : activeModelFamily.label}</DialogTitle>
            <DialogDescription className="text-quiet">
              {condenseReview ? `${condenseReview.from.toLocaleString()} characters${condenseReview.structured ? " of JSON" : ""} condensed to ${condenseReview.to.toLocaleString()} (this model reads up to ${condenseReview.target.toLocaleString()} with your references). Check it, edit anything, then create.` : null}
            </DialogDescription>
          </DialogHeader>
          {condenseReview ? (
            <div className="space-y-3">
              <Textarea
                aria-label="Condensed prompt"
                value={condenseReview.prompt}
                onChange={(event) => setCondenseReview({ ...condenseReview, prompt: event.target.value })}
                className="min-h-56 rounded-xl text-[14px] leading-relaxed text-white"
              />
              <p className={`text-right text-[11.5px] ${condenseReview.prompt.length > condenseReview.target ? "text-amber-200" : "text-quiet"}`}>{condenseReview.prompt.length.toLocaleString()}/{condenseReview.target.toLocaleString()}</p>
              {condenseReview.kept.length ? <p className="text-[12.5px] text-quiet"><span className="text-ink-1">Kept:</span> {condenseReview.kept.join(" · ")}</p> : null}
              {condenseReview.dropped.length ? <p className="text-[12.5px] text-amber-100/90"><span className="text-amber-100">Left out:</span> {condenseReview.dropped.join(" · ")}</p> : null}
            </div>
          ) : null}
          <DialogFooter className="gap-2">
            <Button variant="ghost" className="rounded-xl" onClick={() => setCondenseReview(null)}>Edit my original</Button>
            <Button
              className="rounded-xl bg-gold-400 font-semibold text-on-gold"
              disabled={!condenseReview?.prompt.trim()}
              onClick={() => {
                if (!condenseReview) return
                setSubject(condenseReview.prompt.trim())
                setCondenseReview(null)
                condenseApprovedRef.current = true
                setGenerateAfterCondense((n) => n + 1)
              }}
            >
              <Sparkles className="mr-2 h-4 w-4" />Use this and create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {!tabs && <div className="workspace-builder-tabs flex flex-wrap items-center gap-2" role="group" aria-label="Create view">
        <Button
          type="button"
          variant={activeTab === "builder" ? "liquidMetalCyan" : "liquidMetal"}
          onClick={() => setActiveTab("builder")}
          aria-pressed={activeTab === "builder"}
          className="h-9 px-5 text-xs font-medium transition-all duration-200"
        >
          Create
        </Button>
        <Button
          type="button"
          variant={activeTab === "ads" ? "liquidMetalCyan" : "liquidMetal"}
          onClick={() => setActiveTab("ads")}
          aria-pressed={activeTab === "ads"}
          className="h-9 px-5 text-xs font-medium transition-all duration-200"
        >
          Ads &amp; UGC
        </Button>
        {activeTab === "storyboard" || storyboardItems.length > 0 ? (
        <Button
          type="button"
          variant={activeTab === "storyboard" ? "liquidMetalCyan" : "liquidMetal"}
          onClick={() => setActiveTab("storyboard")}
          aria-pressed={activeTab === "storyboard"}
          className="h-9 px-5 text-xs font-medium transition-all duration-200"
        >
          Storyboard ({storyboardItems.length})
        </Button>
        ) : null}
      </div>}

      {activeTab === "builder" ? (
    <div className="workspace-builder-grid">
      <Card className={setupCardClass}>
        <CardContent className="space-y-5 px-4 pb-5 pt-0 sm:px-5">
          <div className={sectionClass}>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="fast-video-prompt" className="text-[13px] font-medium text-ink-1">Your idea</label>
                {currentReferences.some((ref) => ref.applied) && <span className={`text-[11px] ${promptBudget.overflow ? "text-gold-300" : "text-white/40"}`} aria-live="polite">Prompt + references: {promptBudget.used.toLocaleString()}/{promptBudget.limit.toLocaleString()}{promptBudget.overflow ? " · we'll condense it for you" : ""}</span>}
                {!currentReferences.some((ref) => ref.applied) && subject.length > 600 && <span className={`text-[11px] ${promptBudget.overflow ? "text-gold-300" : "text-white/40"}`} aria-live="polite">{subject.length.toLocaleString()}/{promptBudget.limit.toLocaleString()}{promptBudget.overflow ? " · we'll condense it for you" : ""}</span>}
                {promptBudget.overflow > 0 && <details className="text-xs text-white/70"><summary>Review automatic shortening</summary><p className="whitespace-pre-wrap">{fitReferencePrompt(continuityClause ? `${subject.trim()}, ${continuityClause}` : subject.trim(), buildGenerationReferences()).subject}</p><p>{fitReferencePrompt(continuityClause ? `${subject.trim()}, ${continuityClause}` : subject.trim(), buildGenerationReferences()).notes.join(" ")}</p><p>Additional frame, style and scene instructions are applied when the request is assembled.</p></details>}
              </div>
              <MentionTextarea
                id="fast-video-prompt"
                value={subject}
                onChange={setSubject}
                references={labelledReferences}
                placeholder="e.g. A skateboarder glides through neon Tokyo at night, slow motion. Type @ to use a reference."
                className="studio-field min-h-32 resize-none rounded-xl text-[15px] text-white placeholder:text-white/40 leading-relaxed md:text-sm"
              />
              <TalkButton className="-ml-3" />
            </div>
            <details className="group/helper -mx-2 rounded-xl transition-colors open:bg-white/[0.02]">
              <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-white/[0.03] [&::-webkit-details-marker]:hidden">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-gold-300"><WandSparkles className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-medium text-ink-1">Help me write it</span>
                  <span className="block text-[12.5px] text-quiet">Say it your way. The Assistant Director turns it into a pro prompt.</span>
                </span>
                <ChevronDown className="size-4 shrink-0 text-quiet transition-transform duration-300 group-open/helper:rotate-180" />
              </summary>
              <div className="px-1 pb-1">
                <StudioAdPanel
                  promptPreview={subject}
                  onApplyPacket={handleApplyAdToFastTrack}
                  initialOutputType="image"
                  outputType={createKind}
                  onOutputTypeChange={setCreateKind}
                  onProviderChange={setAdProvider}
                  embedded={false}
                  showHistory={false}
                  context={{ generationModelHint: activeModelFamily.label }}
                />
              </div>
            </details>
            {!subject.trim() || PROMPT_TEMPLATES.some((template) => template.prompt === subject.trim()) ? (
              <StudioOptions title="Try an example">
              <TemplateGallery
                templates={PROMPT_TEMPLATES}
                activeId={PROMPT_TEMPLATES.find((template) => template.prompt === subject.trim())?.id ?? null}
                onApply={applyTemplate}
              />
              </StudioOptions>
            ) : null}
          </div>

          <StudioOptions title="Style, camera & lighting"
            summary={STYLE_PRESETS.find(preset => preset.id === stylePresetId)?.name || (motionPresetId || lightingPresetId ? "Custom" : "Optional")}>
          <ShotLookSection
            className="workspace-control-section space-y-3"
            style={{
              selectedId: stylePresetId, onSelect: applyStylePreset, options: styleChipList, totalCount: filteredStyles.length,
              search: styleSearch, onSearch: setStyleSearch, pinnedIds: favoriteStyleIds, recentIds: recentStyleIds,
              onTogglePin: toggleFavoriteStyle, expanded: showAllStyleChips, onToggleExpanded: () => setShowAllStyleChips((prev) => !prev),
            }}
            motion={{
              selectedId: motionPresetId, onSelect: applyMotionPreset, options: motionChipList, totalCount: filteredMotions.length,
              search: motionSearch, onSearch: setMotionSearch, pinnedIds: favoriteMotionIds, recentIds: recentMotionIds,
              onTogglePin: toggleFavoriteMotion, expanded: showAllMotionChips, onToggleExpanded: () => setShowAllMotionChips((prev) => !prev),
            }}
            lighting={{ selectedId: lightingPresetId, onSelect: setLightingPresetId }}
          />
          </StudioOptions>

          <div className={sectionClass}>
            <div className="space-y-3">
              <VideoModelPicker id="quick-video-model" value={modelChoice} onChange={chooseModel} needs={shotNeeds} />
              <div className="flex items-center justify-between">
                <label htmlFor="fast-video-length" className="text-[13px] font-medium text-ink-1">Length</label>
                <span className="text-[13px] tabular-nums text-gold-100">{durationSeconds} seconds</span>
              </div>
              <input
                id="fast-video-length"
                type="range"
                min={lengthRange.min}
                max={lengthRange.max}
                step={1}
                value={durationSeconds}
                onChange={(event) => setDurationSeconds(Number(event.target.value))}
                className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-gold-300"
              />
              <div className="flex items-center justify-between text-[12px] text-quiet">
                <span>{lengthRange.min}–{lengthRange.max}s with {modelChoice === "auto" ? "Auto" : activeModelFamily.label}</span>
                <span>
                  Uses {fastTrackUnitsForDuration(durationSeconds)} {fastTrackUnitsForDuration(durationSeconds) === 1 ? "generation" : "generations"}
                </span>
              </div>
              {(() => {
                // Spoken lines longer than the clip get rushed and fall out of lip-sync.
                const fit = speechFit(subject, durationSeconds)
                return fit.words && !fit.fits && !activeLipSyncId ? (
                  <p role="status" className="text-[12.5px] leading-snug text-amber-100/90">
                    Your lines have {fit.words} words; a {durationSeconds}-second video fits about {fit.maxWords}. Make it longer or trim the lines so the lips stay in sync.
                  </p>
                ) : null
              })()}
            </div>
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              aria-expanded={showAdvanced}
              data-control="more-options"
              className="-mx-2 flex min-h-[52px] w-[calc(100%+16px)] items-center gap-3 rounded-xl px-2 text-left transition-colors hover:bg-white/[0.03]"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-gold-300"><SlidersHorizontal className="size-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium text-ink-1">More options</span>
                <span className="block text-[12.5px] text-quiet">Shape, references and frames</span>
              </span>
              <ChevronDown className={`size-4 shrink-0 text-quiet transition-transform duration-300 ${showAdvanced ? "rotate-180" : ""}`} />
            </button>
            {showAdvanced ? (
              <div className={`${subtlePanelClass} space-y-3`}>
                <SegmentedPreset
                  label="Video shape"
                  options={FAST_VIDEO_ASPECT_RATIOS}
                  value={aspectRatio}
                  onChange={setAspectRatio}
                  render={(ratio, active) => <><AspectGlyph ratio={ratio} active={active} />{ratio}</>}
                />
                <SegmentedPreset
                  label="How creative should it get?"
                  options={FAST_VIDEO_VARIATIONS}
                  value={variation}
                  onChange={setVariation}
                />
                <MediaReferenceManager
                  key={`${selectedProjectId}:${selectedSceneId}`}
                  references={currentReferences}
                  onChange={updateCurrentReferences}
                  lockedRoles={lockedRoleOwners(continuityEnabled, continuityLocks, continuitySources, labelledReferences)}
                  model={activeModelFamily.i2vModel}
                  modelLabel={activeModelFamily.label}
                  hasStartFrame={Boolean(shotFrames?.start) || Boolean(referenceImageUrl)}
                  projectId={selectedProjectId || null}
                  sceneId={selectedSceneId || null}
                  onBusy={setIsUploading}
                  disabled={isReferenceSyncing || isGenerating || status === "processing"}
                />
                {(() => {
                  const audios = labelledReferences.filter((ref) => ref.mediaType === "audio" && ref.applied)
                  if (!audios.length) return null
                  const active = audios.find((ref) => ref.id === activeLipSyncId)
                  return (
                    <div className="space-y-2 rounded-xl border border-line bg-white/[0.02] p-3">
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 accent-gold-400"
                          checked={Boolean(active)}
                          onChange={(event) => { setLipSyncTouched(true); setLipSyncAudioId(event.target.checked ? audios[0].id : null) }}
                        />
                        <span>
                          <span className="block text-[13.5px] font-medium text-ink-1">Sync lips to audio</span>
                          <span className="block text-[12px] leading-snug text-quiet">
                            {active
                              ? <>On: the real sound drives the mouth (Kling AI Avatar Pro). Your Start Frame or Character image sings or speaks your audio, up to {LIP_SYNC_MAX_SECONDS}s, with the original audio in the final clip.</>
                              : <><strong className="text-amber-200">Off: the audio only guides the prompt as text, so the lips won&rsquo;t follow the song.</strong> Turn on to lip-sync.</>}
                          </span>
                        </span>
                      </label>
                      {active && audios.length > 1 ? (
                        <select
                          aria-label="Audio to lip-sync"
                          value={active.id}
                          onChange={(event) => setLipSyncAudioId(event.target.value)}
                          className="h-9 w-full rounded-lg border border-line bg-white/5 px-2 text-[12px] text-white [color-scheme:dark]"
                        >
                          {audios.map((ref) => <option key={ref.id} value={ref.id}>{ref.label} {ref.name}</option>)}
                        </select>
                      ) : null}
                    </div>
                  )
                })()}
                <ShotFramesPanel
                  frames={shotFrames}
                  onChange={setShotFrames}
                  modelFamilyId={frameFamily.id}
                  modelLabel={frameFamily.label}
                  captureSource={videoUrl ? {
                    url: useDirectVideoUrl ? videoUrl : `/api/media/proxy?url=${encodeURIComponent(videoUrl)}`,
                    currentTime: () => videoRef.current?.currentTime ?? 0,
                    shotId: activeSavedClipId || taskId,
                    label: "Current clip",
                  } : null}
                  onBusy={setIsFrameBusy}
                  disabled={isReferenceSyncing || isGenerating || status === "processing"}
                />
                <ReferenceLibrarySync
                  references={referenceLibrary}
                  onLoad={setReferenceLibrary}
                  frames={shotFrames}
                  onLoadFrames={setShotFrames}
                  onBusy={setIsReferenceSyncing}
                  disabled={isUploading || isFrameBusy || isGenerating || status === "processing"}
                />
                {referenceImageUrl && <div className="rounded-xl border border-amber-300/20 p-3 text-xs text-amber-100">
                  A legacy starting image is still attached.
                  <Button type="button" variant="ghost" size="sm" onClick={() => setReferenceImageUrl("")}>Remove legacy image</Button>
                </div>}
                <ContinuityPanel
                  enabled={continuityEnabled}
                  onToggleEnabled={() => setContinuityEnabled((prev) => !prev)}
                  locks={continuityLocks}
                  onToggleLock={(key) =>
                    setContinuityLocks((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  values={continuityValues}
                  onChangeValue={(key, value) =>
                    setContinuityValues((prev) => ({ ...prev, [key]: value }))
                  }
                  sources={continuitySources}
                  onChangeSource={(key, referenceId) =>
                    setContinuitySources((prev) => ({ ...prev, [key]: referenceId }))
                  }
                  references={labelledReferences}
                />
              </div>
            ) : null}
          </div>


          <button type="button" disabled={isGenerating} onClick={() => void handleGenerate(true)} className="flex items-center gap-1.5 text-[12.5px] text-quiet underline decoration-gold-400/40 underline-offset-4 transition hover:text-gold-100">See exactly what will be sent (free preview)</button>
          {requestPreview && <details open className="rounded-lg border border-white/20 p-3 text-sm"><summary>Request preview · {requestPreview.model}</summary><p className="whitespace-pre-wrap">{requestPreview.prompt}</p><ul>{requestPreview.referenceDelivery.map((item, index) => <li key={index}>{item.label}: {item.as}</li>)}</ul><p className="text-xs text-white/60">Preview reflects settings when requested. Refresh after editing.</p></details>}
          <div
            ref={quickForm([createKind, aspectRatio, modelFamilyId, durationSeconds, variation, adProvider, templateId,
              stylePresetId, motionPresetId, lightingPresetId, selectedProjectId, selectedSceneId, activeLipSyncId,
              shotFrames, currentReferences.filter(ref => ref.applied), referenceImageUrl, subject, continuityClause])}
            data-shape={aspectRatio} data-busy={isUploading || isReferenceSyncing || isGenerating || isCondensing}
            data-look={STYLE_PRESETS.find((preset) => preset.id === stylePresetId)?.name} data-references={currentReferences.filter((ref) => ref.applied).length || undefined} className="workspace-generate-bar sticky bottom-0 z-10 rounded-2xl bg-obsidian-950/95 p-4 shadow-[0_-20px_40px_-20px_rgba(0,0,0,0.95)] backdrop-blur-xl">
            {createKind === "image" ? <div className="mb-3 flex justify-center"><QuickFlowSteps step={flow.step} done={flow.done} /></div> : null}
            <span className={`block rounded-2xl ${isGenerating ? "" : "lux-ring-glow"}`}>
              {createKind === "image" ? (
                <Button
                  type="button"
                  variant="liquidMetalPrimary"
                  onClick={() => {
                    if (flow.step === 3 && quickImage.state.phase === "ready") void animateStill(quickImage.state.url)
                    else handleGenerateImage()
                  }}
                  disabled={quickImage.state.phase === "generating" || animatingStill || (flow.step === 4 && isGenerating)}
                  className="h-14 w-full rounded-2xl text-sm tracking-wide"
                >
                  {quickImage.state.phase === "generating" || animatingStill || (flow.step === 4 && isGenerating)
                    ? <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    : flow.step === 3 ? <Check className="mr-2 h-5 w-5" /> : <ImageIcon className="mr-2 h-5 w-5" />}
                  {quickImage.state.phase === "generating" ? "Making your still…"
                    : animatingStill || (flow.step === 4 && isGenerating) ? "Animating…"
                    : flow.step === 3 ? "Approve & animate"
                    : flow.step === 4 ? "Make a new still"
                    : "Generate still"}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="liquidMetalPrimary"
                  onClick={handleGenerate}
                  disabled={isGenerating}
                  className="h-14 w-full rounded-2xl text-sm tracking-wide"
                >
                  {isGenerating || isCondensing ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Sparkles className="mr-2 h-5 w-5" />}
                  {isCondensing ? "Condensing your idea…" : "Create video"}
                </Button>
              )}
            </span>
            {createKind === "image" ? (
              <p className="mt-2 text-center text-[12px] text-quiet">
                One still first, so you can check the look before the video.{" "}
                <button type="button" onClick={() => setCreateKind("video")} className="text-gold-200 underline underline-offset-2 hover:text-gold-100">Skip to video</button>
              </p>
            ) : (
              <p className="mt-2 text-center text-[12px] text-quiet">
                Straight to video, no still to approve.{" "}
                <button type="button" onClick={() => setCreateKind("image")} className="text-gold-200 underline underline-offset-2 hover:text-gold-100">Use the 4 steps</button>
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-6">
        <div id="quick-image" className="scroll-mt-20">
          <QuickImageCard
            state={quickImage.state}
            animating={animatingStill || isGenerating}
            animated={flow.step === 4}
            onAnimate={(url) => void animateStill(url)}
            onRetry={handleGenerateImage}
            onDismiss={quickImage.reset}
          />
        </div>
        <Card id="create-preview" data-idle={!videoUrl && status !== "processing" ? "true" : undefined} className="workspace-preview-panel min-w-0 scroll-mt-20 overflow-hidden">
          <CardHeader className="px-6 pt-6 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-2xl font-light tracking-[-0.02em]">Your video</CardTitle>
                <p className="mt-1.5 text-sm text-quiet">It plays here when it&rsquo;s ready. Usually 2–5 minutes.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-3 py-1 text-[11px] ${
                  status === "completed" ? "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200/80" :
                  status === "processing" ? "border-gold-400/20 bg-gold-400/[0.08] text-gold-200/80" :
                  status === "failed" ? "border-rose-400/20 bg-rose-400/[0.08] text-rose-200/80" :
                  "border-line bg-white/[0.04] text-white/60"
                }`}>{renderStatusText()}</span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5 px-6 pb-6">
            <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-black shadow-[0_0_0_0.5px_color-mix(in_srgb,var(--gold-400)_6%,transparent),0_32px_80px_-30px_rgba(0,0,0,0.95)]">
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_120%,color-mix(in_srgb,var(--gold-400)_12%,transparent),transparent_55%)]" />
              <div className="aspect-video">
                {videoUrl ? (
                  <video
                    key={`${videoUrl}-${useDirectVideoUrl}`}
                    ref={videoRef}
                    src={useDirectVideoUrl ? videoUrl : `/api/media/proxy?url=${encodeURIComponent(videoUrl)}`}
                    className="h-full w-full object-contain"
                    controls
                    autoPlay
                    playsInline
                    preload="auto"
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => setIsPlaying(false)}
                    onVolumeChange={() => {
                      const node = videoRef.current
                      if (!node) return
                      setIsMuted(node.muted)
                      setVolume(node.volume)
                    }}
                    onLoadedMetadata={() => {
                      const node = videoRef.current
                      if (!node) return
                      setIsPlaying(!node.paused)
                      setIsMuted(node.muted)
                      setVolume(node.volume)
                    }}
                    onError={() => {
                      if (!useDirectVideoUrl) {
                        setUseDirectVideoUrl(true)
                      }
                    }}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center px-4 text-center text-sm text-white/45">
                    {status === "processing" ? (
                      <div className="lux-fade flex w-full max-w-md flex-col items-center gap-5">
                        <div className="relative grid size-20 place-items-center">
                          <span className="absolute inset-0 rounded-full border border-line" />
                          <span className="absolute inset-0 animate-spin rounded-full border border-transparent border-t-gold-300 [animation-duration:1.6s] [box-shadow:0_0_30px_-8px_color-mix(in_srgb,var(--gold-400)_60%,transparent)]" />
                          <span className="absolute inset-3 animate-spin rounded-full border border-transparent border-b-gold-500/70 [animation-direction:reverse] [animation-duration:2.4s]" />
                          <Sparkles className="h-5 w-5 text-gold-300" />
                        </div>
                        <div className="inline-flex items-center gap-2 rounded-full border border-gold-300/30 bg-gold-500/10 px-3.5 py-1.5 text-xs text-gold-100">
                          <span className="lux-live-dot" />
                          {statusMessage}
                        </div>
                        <div className="lux-shimmer h-1.5 w-full rounded-full border border-line" />
                      </div>
                    ) : status === "failed" ? (
                      // The pop-up is gone in seconds, so the reason stays here until the next try.
                      <div role="status" data-testid="video-failed" className="lux-fade max-w-md">
                        <p className="text-lg font-light tracking-tight text-ink-1">Your video wasn&apos;t made</p>
                        <p className="mt-2 text-[13px] leading-relaxed text-quiet">{statusMessage || "Something went wrong. Try again."}</p>
                      </div>
                    ) : (
                      <div className="lux-fade relative flex h-full w-full items-center justify-center">
                        <span className="pointer-events-none absolute left-5 top-5 h-7 w-7 border-l border-t border-gold-400/30" />
                        <span className="pointer-events-none absolute right-5 top-5 h-7 w-7 border-r border-t border-gold-400/30" />
                        <span className="pointer-events-none absolute bottom-5 left-5 h-7 w-7 border-b border-l border-gold-400/30" />
                        <span className="pointer-events-none absolute bottom-5 right-5 h-7 w-7 border-b border-r border-gold-400/30" />
                        <span className="pointer-events-none absolute left-1/2 top-1/2 h-px w-10 -translate-x-1/2 bg-gold-400/25" />
                        <span className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-px -translate-y-1/2 bg-gold-400/25" />
                        <span className="absolute left-6 top-6 hidden items-center gap-1.5 pl-9 text-[13px] text-gold-200/60 sm:flex">
                          <span className="size-1.5 rounded-full bg-[#e0574a] shadow-[0_0_8px_#e0574a]" /> Standby
                        </span>
                        <div className="relative mt-24">
                          <p className="text-lg font-light tracking-tight text-ink-1">Your video appears here</p>
                          <p className="mt-1.5 text-[13px] text-quiet">Describe your idea, then tap Create video.</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {videoUrl ? (
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    variant="liquidMetal"
                    size="sm"
                    onClick={togglePlayback}
                    className="h-9 px-3 text-xs"
                  >
                    {isPlaying ? <Pause className="mr-1.5 h-3.5 w-3.5" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
                    {isPlaying ? "Pause" : "Play"}
                  </Button>
                  <Button
                    type="button"
                    variant="liquidMetal"
                    size="sm"
                    onClick={toggleMute}
                    className="h-9 px-3 text-xs"
                  >
                    {isMuted ? <VolumeX className="mr-1.5 h-3.5 w-3.5" /> : <Volume2 className="mr-1.5 h-3.5 w-3.5" />}
                    {isMuted ? "Muted" : "Sound"}
                  </Button>
                  <div className="flex min-w-[130px] flex-1 items-center gap-2 rounded-lg border border-line bg-white/[0.03] px-2.5 py-1.5">
                    <span className="text-[11px] text-white/45">Vol</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={volume}
                      onChange={(event) => handleVolumeChange(Number(event.target.value))}
                      className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-gold-300"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="liquidMetal"
                    size="sm"
                    onClick={toggleFullscreen}
                    className="h-9 px-3 text-xs"
                  >
                    <Maximize2 className="mr-1.5 h-3.5 w-3.5" />
                    Fullscreen
                  </Button>
                </div>
              </div>
            ) : null}

            <ShotPreviewTimeline
              videoRef={videoRef}
              videoUrl={videoUrl}
              isPlaying={isPlaying}
              onCaptureFrame={(dataUrl, timeSeconds) => {
                const a = document.createElement("a")
                a.href = dataUrl
                a.download = `frame-${timeSeconds.toFixed(2)}s.png`
                a.click()
                toast.success(`Frame captured at ${timeSeconds.toFixed(2)}s`)
              }}
              storyboardUrls={storyboardItems.filter((i) => i.url).map((i) => i.url)}
            />



            {videoUrl ? (
              <div className="lux-rise rounded-2xl border border-line bg-white/[0.02] p-4">
                <VisualReview url={videoUrl} />
                <p className="mb-3 text-[13px] font-medium text-ink-1">Your video is ready</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <a
                    href={downloadHref}
                    download={downloadFilename}
                    className="inline-flex h-12 items-center justify-center rounded-xl bg-gold-400 px-4 text-[14px] font-semibold text-on-gold transition hover:brightness-105"
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Download
                  </a>
                  <Button
                    type="button"
                    variant="liquidMetal"
                    onClick={() => void handleShareVideo()}
                    className="h-12 rounded-xl text-[14px]"
                  >
                    <Share2 className="mr-2 h-4 w-4" />
                    Share
                  </Button>
                  <Button
                    type="button"
                    variant="liquidMetalCyan"
                    onClick={() => void handleSaveOutput()}
                    disabled={isSavingOutput}
                    className="h-11 rounded-xl text-[13px]"
                  >
                    <Save className="mr-2 h-4 w-4" />
                    {isSavingOutput ? "Saving…" : "Save to my videos"}
                  </Button>
                  <Button
                    type="button"
                    variant="liquidMetal"
                    onClick={handleGenerate}
                    disabled={isGenerating}
                    className="h-11 rounded-xl text-[13px]"
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    Try another take
                  </Button>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
                  <button
                    type="button"
                    onClick={() => addToStoryboard({
                      sourceClipId: taskId,
                      url: videoUrl,
                      subject: subject.trim(),
                      prompt: finalPrompt || subject.trim(),
                      durationSeconds,
                      modelFamilyId,
                    })}
                    className="inline-flex items-center gap-1.5 text-gold-200/90 transition hover:text-gold-50"
                  >
                    <Clapperboard className="h-3.5 w-3.5" /> Add to a longer film
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const picker = document.getElementById("quick-video-model") as HTMLDetailsElement | null
                      if (!picker) return
                      picker.open = true
                      picker.scrollIntoView({ block: "center" })
                      picker.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true })
                    }}
                    className="inline-flex items-center gap-1.5 text-quiet transition hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Try another model
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(finalPrompt || subject.trim())
                        toast.success("Prompt copied")
                      } catch {
                        toast.error("Failed to copy prompt")
                      }
                    }}
                    className="inline-flex items-center gap-1.5 text-quiet transition hover:text-white"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Copy prompt
                  </button>
                  <button type="button" onClick={handleClearSession} className="ml-auto text-quiet transition hover:text-rose-200">
                    Start over
                  </button>
                </div>
              </div>
            ) : null}

            <details className="group/pro rounded-2xl border border-white/[0.06] bg-white/[0.02]">
              <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <span className="flex-1">
                  <span className="block text-[13.5px] font-medium text-ink-1">More tools</span>
                  <span className="block text-[12px] text-quiet">All takes, saved clips, and sending to a project</span>
                </span>
                <ChevronDown className="size-4 shrink-0 text-gold-300/70 transition-transform duration-300 group-open/pro:rotate-180" />
              </summary>
              <div className="space-y-4 px-3 pb-3">
            <TakesPanel
              takes={takes}
              approvedTakeId={approvedTakeId}
              activeTakeId={activeTakeId}
              onSelectTake={handleSelectTake}
              onApproveTake={handleApproveTake}
              onDeleteTake={handleDeleteTake}
              onRetry={handleRetryAsTake}
              onRetrySaved={(take) => void retrySavedTake(take)}
              isRetrying={isGenerating}
            />

            <GenerationJobsPanel />

            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[13px] text-white/35 font-medium">Saved Outputs</p>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-white/30">{savedClips.length}</span>
                  <Button
                    type="button"
                    variant="liquidMetal"
                    size="sm"
                    onClick={handleClearAllClips}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    Clear
                  </Button>
                </div>
              </div>
              {savedClips.length === 0 ? (
                <p className="text-xs text-white/40">Saved clips appear here for fast compare and reuse.</p>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1 snap-x">
                  {savedClips.map((clip) => (
                    <div
                      key={clip.id}
                      className={`min-w-[260px] snap-start rounded-lg border p-2.5 transition-all duration-200 ${
                        activeSavedClipId === clip.id
                          ? "border-gold-400/30 bg-gold-500/[0.08]"
                          : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12]"
                      }`}
                    >
                      <button
                        type="button"
                        className="w-full text-left"
                        onClick={() => handleLoadClip(clip)}
                      >
                        <p className="truncate text-xs font-medium text-white/85">{clip.subject || "Saved clip"}</p>
                        <p className="mt-1 text-[11px] text-white/35">{new Date(clip.createdAt).toLocaleString()}</p>
                      </button>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[11px] text-gold-300/60">{getKieVideoModelFamily(clip.modelFamilyId).label}</span>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="liquidMetal"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() =>
                              addToStoryboard({
                                sourceClipId: clip.id,
                                url: clip.url,
                                subject: clip.subject,
                                prompt: clip.prompt,
                                durationSeconds: clip.durationSeconds,
                                modelFamilyId: clip.modelFamilyId,
                              })
                            }
                          >
                            Add
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 rounded-md text-white/40 hover:bg-white/[0.06] hover:text-white/70"
                            onClick={() => handleDeleteClip(clip.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <details className="group rounded-2xl border border-white/[0.06] bg-obsidian-950/60 text-white shadow-none backdrop-blur-sm">
              <summary className="flex cursor-pointer select-none items-center gap-2 px-5 py-4 text-sm font-medium text-white/80 hover:text-white transition [&::-webkit-details-marker]:hidden">
                <Film className="h-4 w-4 text-gold-300/60" />
                <span className="flex-1">Storyboard Destination</span>
                <span className="text-[11px] text-white/40">
                  {hasStoryboardDestination && selectedScene
                    ? `${selectedProject?.name} / ${selectedScene.name}`
                    : "Not configured"}
                </span>
                <svg className="h-4 w-4 text-white/30 transition-transform group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
              </summary>
              <div className="space-y-4 px-5 pb-5">
                <div className="grid gap-2">
                  <label className="text-[13px] text-white/50">Delivery Mode</label>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => setDestinationMode("append")}
                      className={optionClass(destinationMode === "append")}
                    >
                      Add New Shot
                    </button>
                    <button
                      type="button"
                      onClick={() => setDestinationMode("create_scene")}
                      className={optionClass(destinationMode === "create_scene")}
                    >
                      Create Scene
                    </button>
                    <button
                      type="button"
                      onClick={() => setDestinationMode("replace_shot")}
                      className={optionClass(destinationMode === "replace_shot")}
                    >
                      Replace Shot
                    </button>
                  </div>
                  <p className="text-[11px] text-white/45">
                    Your clip stays here; a copy goes into the project and scene you choose.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[13px] text-white/50">Project</label>
                    <select
                      value={selectedProjectId}
                      onChange={(event) => setSelectedProjectId(event.target.value)}
                      className="h-11 w-full rounded-xl border border-line bg-white/5 px-3 text-sm text-white"
                    >
                      {projects.map((project) => (
                        <option key={project.id} value={project.id} className="bg-obsidian-900">
                          {project.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={destinationMode === "create_scene" ? "opacity-60" : ""}>
                    <label className="mb-1 block text-[13px] text-white/50">Scene</label>
                    <select
                      value={selectedSceneId}
                      onChange={(event) => setSelectedSceneId(event.target.value)}
                      className="h-11 w-full rounded-xl border border-line bg-white/5 px-3 text-sm text-white"
                      disabled={destinationMode === "create_scene"}
                    >
                      {(selectedProject?.scenes || []).map((scene) => (
                        <option key={scene.id} value={scene.id} className="bg-obsidian-900">
                          {scene.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {destinationMode === "create_scene" ? (
                  <div>
                    <label className="mb-1 block text-[13px] text-white/50">New Scene Name</label>
                    <Input
                      value={newSceneName}
                      onChange={(event) => setNewSceneName(event.target.value)}
                      placeholder="INT. SHOWROOM - GOLDEN HOUR"
                      className="h-11 rounded-xl border-line bg-white/5 text-white placeholder:text-white/35"
                    />
                  </div>
                ) : null}

                {destinationMode === "replace_shot" ? (
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="block text-[13px] text-white/50">Shot To Replace</label>
                      {isSceneShotsLoading ? <span className="text-[11px] text-gold-100">Loading shots...</span> : null}
                    </div>
                    <select
                      value={replaceShotId}
                      onChange={(event) => setReplaceShotId(event.target.value)}
                      className="h-11 w-full rounded-xl border border-line bg-white/5 px-3 text-sm text-white"
                      disabled={isSceneShotsLoading || sceneShotOptions.length === 0}
                    >
                      {sceneShotOptions.length === 0 ? (
                        <option value="" className="bg-obsidian-900">
                          No shots available in this scene
                        </option>
                      ) : (
                        sceneShotOptions.map((shot) => (
                          <option key={shot.id} value={shot.id} className="bg-obsidian-900">
                            {shot.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                ) : null}

                <Button
                  type="button"
                  onClick={handlePromote}
                  disabled={
                    isPromoting ||
                    isRoutingOutput ||
                    !videoUrl ||
                    !selectedProjectId ||
                    (destinationMode !== "create_scene" && !selectedSceneId) ||
                    (destinationMode === "create_scene" && !newSceneName.trim()) ||
                    (destinationMode === "replace_shot" && (!replaceShotId || sceneShotOptions.length === 0))
                  }
                  className="h-11 w-full rounded-xl border border-gold-300/30 bg-gold-500/10 text-gold-100 hover:bg-gold-500/20"
                >
                  {isPromoting || isRoutingOutput ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRightLeft className="mr-2 h-4 w-4" />}
                  {destinationMode === "append"
                    ? "Send As New Shot"
                    : destinationMode === "create_scene"
                      ? "Create Scene And Send"
                      : "Replace Selected Shot"}
                </Button>
              </div>
            </details>
              </div>
            </details>

            {process.env.NODE_ENV !== "production" ? (
              <details className="rounded-xl border border-line bg-black/30 p-3 text-xs text-white/70">
                <summary className="cursor-pointer select-none text-white/80">
                  Developer Debug
                  {traceId ? ` · ${traceId.slice(0, 8)}` : ""}
                </summary>
                <div className="mt-2 max-h-52 space-y-2 overflow-y-auto pr-1 font-mono text-[11px] leading-relaxed text-white/65">
                  {debugEvents.length === 0 ? (
                    <p>No debug events yet.</p>
                  ) : (
                    debugEvents.map((event, index) => (
                      <div key={`${event.at}-${event.step}-${index}`} className="rounded border border-line bg-white/5 p-2">
                        <div className="text-gold-300">{event.step}</div>
                        <div className="text-white/40">{event.at}</div>
                        {event.details ? <pre className="mt-1 whitespace-pre-wrap break-words">{JSON.stringify(event.details, null, 2)}</pre> : null}
                      </div>
                    ))
                  )}
                </div>
              </details>
            ) : null}
          </CardContent>
        </Card>

      </div>
    </div>
      ) : activeTab === "ads" ? (
    <section id="ads-ugc" aria-label="Ads and UGC" className="mx-auto w-full max-w-3xl">
      <Card className={setupCardClass}>
        <CardContent className="space-y-4 px-4 pb-5 pt-5 sm:px-5">
          <div>
            <h2 className="text-xl font-light tracking-[-0.02em] text-white">Ads &amp; UGC</h2>
            <p className="mt-1 text-[13px] text-quiet">Social ads from a product brief, or a voiced motion ad from a storyboard.</p>
          </div>
          <details data-production="ugc" open={SIMPLE_STUDIO || requestedMode === "ads" || undefined} className="group/campaign -mx-2 rounded-xl transition-colors open:bg-white/[0.02]">
            <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-white/[0.03] [&::-webkit-details-marker]:hidden">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-gold-300"><ListChecks className="size-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium text-ink-1">Make an ad or a set</span>
                <span className="block text-[12.5px] text-quiet">UGC · Describe your product, get one social ad, or up to five at once.</span>
              </span>
              <ChevronDown className="size-4 shrink-0 text-quiet transition-transform duration-300 group-open/campaign:rotate-180" />
            </summary>
            <div className="space-y-4 px-2 pb-3 pt-1">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[12px] font-medium text-quiet">Your product or brief</label>
              <div className="flex items-center gap-1.5">
                {isCampaignHistoryLoading ? <Loader2 className="h-3 w-3 animate-spin text-white/45" /> : null}
                {campaignEngineModel ? (
                  <span className="rounded-full border border-gold-300/20 bg-gold-500/10 px-2 py-0.5 text-[11px] text-gold-100">
                    {campaignEngineModel}
                  </span>
                ) : null}
              </div>
            </div>
            {campaignHistory.length > 0 ? (
              <StudioOptions title="Recent ad sets" summary={String(campaignHistory.length)}>
              <div className="space-y-1.5 rounded-xl border border-line bg-white/[0.03] p-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-gold-300/80">Recent ad sets</p>
                  <span className="text-[11px] text-white/40">{campaignHistory.length}</span>
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {campaignHistory.map((campaign) => (
                    <div
                      key={campaign.id}
                      className={`min-w-[190px] rounded-xl border p-2.5 transition ${
                        campaignId === campaign.id
                          ? "border-gold-300/35 bg-gold-500/10"
                          : "border-line bg-black/20"
                      }`}
                    >
                      <button type="button" onClick={() => openCampaign(campaign)} className="block w-full text-left">
                        <p className="truncate text-[11px] font-medium text-white/80">{campaign.name}</p>
                        <p className="mt-1 text-[11px] text-white/45">{campaign.status} · {campaign.items.length} assets</p>
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleDeleteCampaign(campaign.id)}
                        className="mt-2 h-7 rounded-lg px-2 text-[11px] text-quiet hover:bg-rose-500/15 hover:text-rose-200"
                      >
                        <Trash2 className="mr-1 h-3 w-3" />
                        Delete
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
              </StudioOptions>
            ) : null}
            <CampaignBriefInput
              ref={campaignBriefInput}
              value={campaignBrief}
              onChange={setCampaignBrief}
              references={campaignReferences}
              placeholder="Describe your product or idea (type @ to tag a character or product)"
              className="studio-field min-h-20 resize-none rounded-xl text-white placeholder:text-white/35"
            />
            <StudioOptions title="References & style"
              summary={`${campaignSettings.aspectRatio} · ${campaignSettings.durationSeconds}s`}
              attention={campaignHasReferences || isCampaignReferenceBusy}>
            <CampaignReferencesPanel
              value={campaignReferences}
              onChange={setCampaignReferences}
              settings={campaignSettings}
              onSettingsChange={setCampaignSettings}
              effectiveModel={campaignModel ?? modelFamilyId}
              modelLabel={campaignModel ? getKieVideoModelFamily(campaignModel).label : "Auto"}
              prompt={campaignBrief || subject}
              onBusy={setIsCampaignReferenceBusy}
              onInsertTag={(tag) => campaignBriefInput.current?.insertTag(tag)}
              disabled={isPlanningCampaign || isGeneratingCampaign}
            />
            </StudioOptions>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[12px] font-medium text-quiet">How many ads</p>
                <div role="radiogroup" aria-label="How many ads" className="grid grid-cols-5 gap-1 rounded-xl border border-white/[0.07] bg-black/30 p-1">
                  {[1, 2, 3, 4, 5].map((count) => (
                    <button
                      key={count}
                      type="button"
                      role="radio"
                      aria-checked={campaignAssetCount === count}
                      onClick={() => setCampaignAssetCount(count)}
                      className={`h-8 min-w-10 rounded-lg text-[13px] font-medium transition ${
                        campaignAssetCount === count
                          ? "bg-gold-400 text-on-gold"
                          : "text-quiet hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>
              <Button
                type="button"
                variant="studio"
                data-plan="ugc"
                ref={productionForm({
                  brief: campaignBrief, write: setCampaignBrief, count: campaignAssetCount, setCount: setCampaignAssetCount,
                  available: sessionRestored && !campaignId && !campaignPlan && !campaignItems.length
                    && !isCampaignReferenceBusy && !isPlanningCampaign && !isGeneratingCampaign,
                  context: [campaignReferences, selectedProjectId, selectedSceneId, modelFamilyId, referenceImageUrl, continuityClause],
                  action: planAdsAction(campaignAssetCount, campaignSettings, labelledCampaignReferences(campaignReferences).length, Boolean(referenceImageUrl) && !campaignHasReferences),
                  settings: campaignSettings, setSettings: (value) => setCampaignSettings(value as AdSettings),
                  fit: (wanted) => fitAdSettings(campaignSettings, wanted, (override) => recommendedCampaignModel(campaignReferences, override)),
                  fresh: canStartNewCampaign ? startNewCampaign : undefined,
                })}
                onClick={handlePlanCampaign}
                disabled={isPlanningCampaign}
                aria-busy={isPlanningCampaign}
                className="h-11 w-full rounded-xl text-[13.5px]"
              >
                {isPlanningCampaign ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ListChecks className="mr-2 size-4" />}
                {isPlanningCampaign ? "Planning your ads…" : `Plan ${campaignAssetCount} ${campaignAssetCount === 1 ? "ad" : "ads"}`}
              </Button>
            </div>
            {canStartNewCampaign ? (
              <button type="button" onClick={() => { startNewCampaign() }} className="min-h-11 text-[13px] text-quiet underline-offset-4 transition-colors hover:text-white hover:underline">
                Start a new ad
              </button>
            ) : null}
            {campaignPlan ? (
              <div className="space-y-2 rounded-xl border border-line bg-white/[0.03] p-2.5">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
                  {campaignPlanSummary({
                    title: campaignPlan.campaignSummary.split(/(?<=[.!?])\s/)[0].slice(0, 90),
                    refs: campaignReferences,
                    assetCount: campaignItems.length,
                    aspectRatio: campaignItems[0]?.aspectRatio ?? campaignSettings.aspectRatio,
                  }).map((row) => (
                    <div key={row.label} className="contents">
                      <dt className="text-faint">{row.label}</dt>
                      <dd className={`min-w-0 truncate ${row.value === "Attached" ? "text-gold-100" : "text-ink-1"}`}>{row.value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setPlanDetailsOpen((open) => !open)} aria-expanded={planDetailsOpen} className="rounded-lg border border-gold-400/20 px-3 py-1.5 text-[11.5px] text-ink-2 transition hover:border-gold-400/45 hover:text-gold-50">{planDetailsOpen ? "Hide plan details" : "Edit plan"}</button>
                  <Button type="button" variant="studio" size="sm" className="h-8 text-[11.5px]" onClick={handleGenerateCampaign} disabled={isGeneratingCampaign || campaignItems.every((item) => item.status === "completed")}>
                    {isGeneratingCampaign ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1.5 h-3.5 w-3.5" />}Generate campaign
                  </Button>
                </div>
                {planDetailsOpen ? <p className="text-[11px] leading-relaxed text-white/50">{campaignPlan.creativeStrategy}</p> : null}
                <div className="space-y-3">
                  {campaignItems.map((item, index) => (
                    <article key={item.id} className="group/ugc overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-white/[0.035] to-black/30 shadow-[0_18px_40px_-28px_rgba(0,0,0,0.9)] transition hover:border-gold-300/30">
                      <header className="flex items-center gap-2.5 px-3 pt-3">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full border border-gold-300/35 bg-gold-400/10 font-serif text-[12px] text-gold-100">{index + 1}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-medium tracking-tight text-ink-1">{item.title}</p>
                          <p className="truncate text-[12px] text-gold-200/60 first-letter:uppercase">{item.conceptType}</p>
                        </div>
                        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] capitalize ${
                          item.status === "completed" ? "bg-emerald-400/10 text-emerald-100"
                            : item.status === "failed" ? "bg-rose-400/10 text-rose-100"
                              : item.status === "processing" || item.status === "queued" ? "bg-gold-400/10 text-gold-100"
                                : "bg-white/5 text-white/55"
                        }`}>
                          <span className={`size-1.5 rounded-full ${
                            item.status === "completed" ? "bg-emerald-300"
                              : item.status === "failed" ? "bg-rose-300"
                                : item.status === "processing" || item.status === "queued" ? "animate-pulse bg-gold-300"
                                  : "bg-white/35"
                          }`} />
                          {item.status}
                        </span>
                      </header>
                      <div className="relative mx-3 mt-3 overflow-hidden rounded-xl border border-line bg-black/50">
                        {item.url ? (
                          <video src={`/api/media/proxy?url=${encodeURIComponent(item.url)}`} className="aspect-[4/5] w-full object-cover" controls playsInline preload="metadata" />
                        ) : (
                          <div className={`grid aspect-[4/5] w-full place-items-center text-center ${item.status === "processing" || item.status === "queued" ? "animate-pulse bg-gradient-to-br from-gold-400/[0.08] via-transparent to-gold-400/[0.05]" : ""}`}>
                            <div className="space-y-1.5 px-6">
                              {item.status === "processing" || item.status === "queued"
                                ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-gold-300/70" />
                                : <Clapperboard className="mx-auto h-5 w-5 text-gold-300/40" />}
                              <p className="text-[11px] text-white/45">{item.status === "processing" || item.status === "queued" ? "Rendering your ad…" : item.status === "failed" ? "Generation failed. Retry below." : "Ready to generate"}</p>
                            </div>
                          </div>
                        )}
                        <div className="pointer-events-none absolute left-2 top-2 flex gap-1">
                          <span className="rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white/80 backdrop-blur">{getKieVideoModelFamily(item.generationModel ? getKieVideoModelFamilyByModel(item.generationModel)?.id : campaignModel ?? item.modelFamilyId).label}</span>
                          <span className="rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white/80 backdrop-blur">{item.durationSeconds}s · {item.aspectRatio}</span>
                        </div>
                      </div>
                      <div className="px-3 pb-3">
                        {planDetailsOpen ? <>
                          <p className="mt-2 line-clamp-2 text-[11px] text-white/55">{item.hook}</p>
                          {item.productInteraction ? <p className="mt-1 line-clamp-2 text-[11px] text-gold-100/70">Interaction: {item.productInteraction}</p> : null}
                        </> : null}
                        <CampaignAssetMeta
                          references={campaignReferences}
                          characterReferenceId={item.characterReferenceId}
                          productReferenceId={item.productReferenceId}
                          completed={item.status === "completed"}
                          flags={item.qualityFlags ?? {}}
                          requireBrandSafety={campaignHasReferences}
                          onApproveBrandSafety={() => {
                            const qualityFlags = { ...(item.qualityFlags ?? {}), no_competitor_logos: "pass" as const, no_unapproved_claims: "pass" as const }
                            updateCampaignItem(item.id, { qualityFlags })
                            void persistCampaignItem(item, { qualityFlags })
                          }}
                          onFlag={(checkId, value) => {
                            const qualityFlags = { ...(item.qualityFlags ?? {}), [checkId]: value }
                            updateCampaignItem(item.id, { qualityFlags })
                            void persistCampaignItem(item, { qualityFlags })
                          }}
                        />

                        {/* Editable prompt */}
                        {editingCampaignItemId === item.id ? (
                          <div className="mt-2 space-y-1.5">
                            <Textarea
                              value={editingPromptValue}
                              onChange={(e) => setEditingPromptValue(e.target.value)}
                              className="min-h-[80px] rounded-lg border-gold-400/25 bg-black/40 text-[11px] leading-relaxed text-white/85 placeholder:text-white/30"
                              placeholder="Edit your prompt..."
                            />
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => void handleSaveEditPrompt(item)}
                                className="h-6 rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2 text-[11px] text-emerald-100 hover:bg-emerald-500/25"
                              >
                                <Check className="mr-1 h-3 w-3" />
                                Save
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={handleCancelEditPrompt}
                                className="h-6 rounded-md border border-line bg-white/5 px-2 text-[11px] text-white/60 hover:bg-gold-400/[0.1]"
                              >
                                <X className="mr-1 h-3 w-3" />
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p
                            className="mt-2 line-clamp-2 cursor-text rounded-lg border border-transparent px-2 py-1.5 text-[11px] leading-relaxed text-white/45 transition hover:border-gold-400/[0.12] hover:bg-white/[0.03] hover:text-white/65"
                            onClick={() => handleStartEditPrompt(item)}
                            title="Click to edit prompt"
                          >
                            {item.masterPrompt}
                          </p>
                        )}
                        {item.error ? <p className="mt-1 text-[11px] text-rose-200">{item.error}</p> : null}
                        <Button
                          type="button"
                          onClick={() => handleAddCampaignItemToStoryboard(item)}
                          disabled={!item.url}
                          className="mt-2.5 h-9 w-full rounded-xl border border-gold-300/35 bg-gold-400/15 text-[11.5px] font-medium text-gold-50 hover:bg-gold-400/25"
                        >
                          <Clapperboard className="mr-1.5 h-3.5 w-3.5" />
                          Add to storyboard
                        </Button>
                        <div className="mt-1.5 grid grid-cols-4 gap-1">
                          {([
                            { label: "Use", icon: Send, onClick: () => handleUseCampaignItem(item), disabled: false },
                            { label: "Edit", icon: Pencil, onClick: () => handleStartEditPrompt(item), disabled: false },
                            { label: "Copy", icon: Copy, onClick: () => void handleCopyCampaignPrompt(item), disabled: false },
                            { label: "Retry", icon: RotateCcw, onClick: () => void handleRetryCampaignItem(item), disabled: isGeneratingCampaign || item.status === "processing" || item.status === "queued" },
                          ] as const).map(({ label, icon: Icon, onClick, disabled }) => (
                            <button
                              key={label}
                              type="button"
                              onClick={onClick}
                              disabled={disabled}
                              className="flex min-w-0 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] text-white/60 transition hover:bg-gold-400/[0.08] hover:text-gold-50 disabled:pointer-events-none disabled:opacity-35"
                            >
                              <Icon className="h-3.5 w-3.5" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button
                    type="button"
                    {...voiceAction("ugc_generate", `Generate ${remainingAds.length} remaining ads, including failed attempts, for ${remainingUnits} video units?`,
                      [campaignId, campaignItems, campaignSettings, campaignReferences, selectedProjectId, referenceImageUrl, aspectRatio, variation, stylePresetId, motionPresetId, lightingPresetId],
                      remainingUnits > 0 && !isCampaignReferenceBusy && !isPlanningCampaign && !isGeneratingCampaign)}
                    onClick={handleGenerateCampaign}
                    data-units={remainingUnits}
                    disabled={isGeneratingCampaign || campaignItems.every((item) => item.status !== "planned" && item.status !== "failed")}
                    className="h-10 rounded-xl border border-gold-300/35 bg-gold-500/12 text-xs text-gold-100 hover:bg-gold-500/20 truncate"
                  >
                    {isGeneratingCampaign ? <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" /> : <Send className="mr-2 h-4 w-4 shrink-0" />}
                    <span className="truncate">Generate ads</span>
                    <span hidden data-ugc-budget ref={registerCampaignBudget} />
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void handleAddCampaignToStoryboard()}
                    disabled={isAddingCampaignToStoryboard || campaignItems.every((item) => !item.url)}
                    className="h-10 rounded-xl border border-line bg-white/5 text-xs text-white/80 hover:bg-gold-400/[0.1]"
                  >
                    {isAddingCampaignToStoryboard ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Clapperboard className="mr-2 h-4 w-4" />}
                    Add All
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
            </div>
          </details>
          {MOTION_AD_ENABLED && <MotionAdCard />}
        </CardContent>
      </Card>
    </section>
      ) : (
        <StoryboardPanel
          items={storyboardItems}
          storyboardSource={storyboardSource}
          projectName={selectedProject?.name}
          sceneName={selectedScene?.name}
          isLoading={isStoryboardLoading}
          isSyncing={isStoryboardSyncing}
          onAddCurrentOutput={() => {
            if (!videoUrl) {
              toast.error("Generate a clip first")
              return
            }
            addToStoryboard({
              sourceClipId: taskId,
              url: videoUrl,
              subject: subject.trim(),
              prompt: finalPrompt || subject.trim(),
              durationSeconds,
              modelFamilyId,
            })
          }}
          onNewShot={handleNewStoryboardShot}
          onRemoveItem={removeStoryboardItem}
          onDuplicateItem={duplicateStoryboardItem}
          onUpdateGroup={updateStoryboardGroup}
          onReorder={reorderStoryboardItems}
          onUpdateNote={updateStoryboardNote}
          onSaveNote={(id) => void saveStoryboardNote(id)}
          onUpdateDirection={(id, direction) => patchStoryboardItem(id, { direction }, false)}
          onSaveDirection={(id) => { const item = storyboardItems.find((entry) => entry.id === id); if (item) patchStoryboardItem(id, { direction: (item.direction || "").trim() }) }}
          onClearGroup={clearStoryboardGroup}
          onDuplicateGroup={duplicateStoryboardGroupToNext}
          onCopyGroupShotList={(group) => void copyStoryboardGroupShotList(group)}
          onGenerateShot={(item) => void handleGenerateStoryboardShot(item)}
          onApproveShot={(item) => void handleApproveStoryboardShot(item)}
          onContinueToNext={handleContinueStoryboardShot}
          onStartNewScene={handleStartNewSceneFromShot}
          onToggleReferenceLock={(item, referenceId, scope) => updateStoryboardReference(item, referenceId, scope ?? "this", "toggle-lock")}
          onRemoveReference={(item, referenceId, scope) => updateStoryboardReference(item, referenceId, scope ?? "this", "remove")}
          onEditShot={(item) => {
            restoreReferences(item.mediaReferences || [])
            setShotFrames({ start: item.startFrame ?? null, end: null, transitionDirection: "" })
            setSubject((item.direction || "").trim() || item.prompt || item.subject)
            setActiveTab("builder")
            toast.success("Loaded shot into Shot Builder")
          }}
          onAddReferenceFiles={(item, files) => void handleAddStoryboardReferenceFiles(item, files)}
          onPatchItem={patchStoryboardItem}
          addingReferencesId={addingReferencesStoryboardId}
          approvingId={approvingStoryboardId}
          generatingId={generatingStoryboardId}
          onSwitchToBuilder={() => setActiveTab("builder")}
          hasOutput={!!videoUrl}
        />
      )}
      {activeTab === "storyboard" && storyboardItems.length > 0 && (
        <StoryboardExportPanel
          storyboardItems={storyboardItems}
          projectId={selectedProjectId || null}
        />
      )}
    </div>
  )
}
