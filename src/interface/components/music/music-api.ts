import {
  approveMusicPictures, assembleMusicVideo, changeMusicCast, changeMusicPicture, changeMusicScene, checkMusicVideo, checkSingerPhoto, createMusicVideo, deleteMusicVideo, editMusicShot, fixMusicWords, freshMusicPicture, listMusicVideos, makeMusicClips, makeMusicLook, makeMusicPictures,
  musicScenesOnly, planMusicVideo, redoMusicClip, replaceMusicPicture, replanMusicShots, retryMusicSong, reviseMusicVideo, setMusicStyle, switchMusicShot, undoMusicEdit,
} from "@/core/actions/music-video"
import { getExportDownloadLink, getLatestRenderJob } from "@/core/actions/timeline"
import { uploadMusicFile } from "./music-files"

/** Everything the page asks the server for, in one place, so the local preview can stand in for it. */
export const musicApi = {
  list: listMusicVideos, create: createMusicVideo, revise: reviseMusicVideo, check: checkMusicVideo, retrySong: retryMusicSong, scenesOnly: musicScenesOnly, plan: planMusicVideo,
  pictures: makeMusicPictures, change: changeMusicPicture, replace: replaceMusicPicture, switchShot: switchMusicShot, edit: editMusicShot, undo: undoMusicEdit, words: fixMusicWords,
  cast: changeMusicCast, outfit: makeMusicLook, replan: replanMusicShots, scene: changeMusicScene, style: setMusicStyle, fresh: freshMusicPicture, approve: approveMusicPictures,
  clips: makeMusicClips, redo: redoMusicClip, assemble: assembleMusicVideo, remove: deleteMusicVideo, upload: uploadMusicFile, face: checkSingerPhoto,
  download: getExportDownloadLink,
  exportState: async (timeline: string) => (await getLatestRenderJob(timeline)).job as { status: string; progress: number | null; stage: string | null; output_url: string | null; error_message: string | null } | null,
  startExport: async (timeline: string): Promise<string | null> => {
    const res = await fetch("/api/timeline/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeline_id: timeline }) })
    return res.ok ? null : ((await res.json().catch(() => ({}))) as { error?: string }).error || "The export couldn't start."
  },
}
export type MusicApi = typeof musicApi
