/** Reading and cutting 16-bit WAV files. Pure, so the exact audio a singing model gets can be tested. */

export type Wav = { rate: number; channels: number; seconds: number; data: Buffer }

export function readWav(bytes: Uint8Array): Wav | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (b.length < 44 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") return null
  let rate = 0, channels = 0
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString("latin1", at, at + 4), size = b.readUInt32LE(at + 4), body = at + 8
    if (id === "fmt ") {
      if (size < 16 || body + 16 > b.length || ![1, 0xfffe].includes(b.readUInt16LE(body)) || b.readUInt16LE(body + 14) !== 16) return null
      channels = b.readUInt16LE(body + 2)
      rate = b.readUInt32LE(body + 4)
      if (channels < 1 || channels > 2 || rate < 8000 || rate > 96000) return null
    } else if (id === "data") {
      if (!rate) return null
      // ffmpeg writes a placeholder size when it streams, so trust the bytes that are really there.
      const frame = channels * 2
      const end = body + Math.floor((Math.min(b.length, body + size) - body) / frame) * frame
      return { rate, channels, seconds: (end - body) / frame / rate, data: b.subarray(body, end) }
    }
    at = body + size + (size % 2)
  }
  return null
}

function writeWav(data: Buffer, rate: number, channels: number) {
  const head = Buffer.alloc(44)
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(channels, 22)
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * channels * 2, 28); head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34)
  head.write("data", 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

/** Exactly `seconds` of sound from `start`, silent past the end of the file, with 10 ms edges so it never clicks. `quiet` are parts of the file to leave silent. */
export function sliceWav(wav: Wav, start: number, seconds: number, quiet: [number, number][] = []): Buffer {
  const frame = wav.channels * 2
  const from = Math.round(start * wav.rate) * frame
  const out = Buffer.alloc(Math.round(seconds * wav.rate) * frame)
  if (from < wav.data.length) wav.data.copy(out, 0, from, Math.min(wav.data.length, from + out.length))
  const frames = out.length / frame, fade = Math.min(Math.floor(wav.rate * 0.01), Math.floor(frames / 2))
  for (const part of quiet) {
    const [a, b] = part.map((t) => Math.round((t - start) * wav.rate)), soft = Math.max(1, Math.round(wav.rate * 0.01))
    for (let f = Math.max(0, a); f < Math.min(frames, b); f++) {
      const left = Math.max(0, 1 - (f - a) / soft, 1 - (b - 1 - f) / soft)
      for (let c = 0; c < wav.channels; c++) { const at = f * frame + c * 2; out.writeInt16LE(Math.round(out.readInt16LE(at) * left), at) }
    }
  }
  for (let i = 0; i < fade; i++) {
    for (let c = 0; c < wav.channels; c++) {
      for (const f of [i, frames - 1 - i]) {
        const at = f * frame + c * 2
        out.writeInt16LE(Math.round(out.readInt16LE(at) * (i / fade)), at)
      }
    }
  }
  return writeWav(out, wav.rate, wav.channels)
}
