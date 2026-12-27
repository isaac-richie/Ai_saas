import { createClient } from "@/infrastructure/supabase/client"
import { MAX_PICTURE_BYTES, MAX_SONG_FILE_BYTES } from "@/core/config/music"

const RATE = 44_100

/** Opens a song in the browser. Only the part the creator picks ever leaves it. */
export async function openSong(file: File): Promise<AudioBuffer> {
  if (file.size > MAX_SONG_FILE_BYTES) throw new Error("That song is over 50 MB. Use an MP3 instead.")
  const context = new OfflineAudioContext(2, 1, RATE)
  try { return await context.decodeAudioData(await file.arrayBuffer()) } catch { throw new Error("That file couldn't be opened as a song. Use an MP3 or WAV.") }
}

/** Loudness along the song, 0 to 1, for drawing it. */
export function songPeaks(song: AudioBuffer, bars: number): number[] {
  const data = song.getChannelData(0), step = Math.max(1, Math.floor(data.length / bars))
  const peaks = Array.from({ length: bars }, (_, b) => {
    let top = 0
    for (let i = b * step; i < Math.min(data.length, (b + 1) * step); i += 16) top = Math.max(top, Math.abs(data[i]))
    return top
  })
  const loudest = Math.max(0.01, ...peaks)
  return peaks.map((p) => p / loudest)
}

/** The picked part as a 16-bit stereo WAV. */
export function cutSongFile(song: AudioBuffer, start: number, seconds: number): Blob {
  const from = Math.floor(start * song.sampleRate), frames = Math.min(song.length - from, Math.round(seconds * song.sampleRate))
  const left = song.getChannelData(0), right = song.numberOfChannels > 1 ? song.getChannelData(1) : left
  const view = new DataView(new ArrayBuffer(44 + frames * 4))
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)) }
  text(0, "RIFF"); view.setUint32(4, 36 + frames * 4, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true)
  view.setUint32(24, song.sampleRate, true); view.setUint32(28, song.sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true)
  text(36, "data"); view.setUint32(40, frames * 4, true)
  const sample = (s: number) => { const c = Math.max(-1, Math.min(1, s)); return c < 0 ? c * 0x8000 : c * 0x7fff }
  for (let i = 0; i < frames; i++) { view.setInt16(44 + i * 4, sample(left[from + i]), true); view.setInt16(46 + i * 4, sample(right[from + i]), true) }
  return new Blob([view], { type: "audio/wav" })
}

/** A picture as a JPEG the models accept. Shots are cropped to `ratio` (width over height); a singer's photo keeps its shape. */
export async function preparePicture(file: File, ratio: number | null): Promise<Blob> {
  if (file.size > MAX_PICTURE_BYTES) throw new Error("That picture is over 12 MB. Use a smaller one.")
  let picture: ImageBitmap
  try { picture = await createImageBitmap(file) } catch { throw new Error("That file couldn't be opened as a picture. Use a JPG, PNG or WebP.") }
  if (Math.min(picture.width, picture.height) < 300) throw new Error("That picture is too small. Use one at least 300 pixels wide.")
  const canvas = document.createElement("canvas")
  let w = picture.width, h = picture.height
  if (ratio) { if (w / h > ratio) w = h * ratio; else h = w / ratio }
  const scale = Math.min(1, 1920 / Math.max(w, h))
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
  const ink = canvas.getContext("2d")!
  ink.fillStyle = "#fff"; ink.fillRect(0, 0, canvas.width, canvas.height)
  // People are usually nearer the top of a photo, so a tall crop keeps more of it.
  ink.drawImage(picture, (picture.width - w) / 2, (picture.height - h) / 3, w, h, 0, 0, canvas.width, canvas.height)
  picture.close()
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("That picture couldn't be read."))), "image/jpeg", 0.92))
}

/** A small copy of a picture, to be looked at rather than used. */
export async function smallPhoto(blob: Blob): Promise<string> {
  const picture = await createImageBitmap(blob), scale = Math.min(1, 768 / Math.max(picture.width, picture.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale)
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  return canvas.toDataURL("image/jpeg", 0.8)
}

/** Saves to the creator's private folder. */
export async function uploadMusicFile(blob: Blob, ext: "wav" | "jpg"): Promise<string> {
  const db = createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) throw new Error("Please sign in again.")
  const path = `${user.id}/${crypto.randomUUID()}.${ext}`
  const { error } = await db.storage.from("media-references").upload(path, blob, { contentType: ext === "wav" ? "audio/wav" : "image/jpeg", upsert: false })
  if (error) throw new Error("The upload didn't finish. Check your connection and try again.")
  return path
}
