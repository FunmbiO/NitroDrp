import { kindOf } from './media'
import { previewSizes } from './previewSizes'

export interface Previews {
  thumb: Blob
  view: Blob
}

const MAX_PHOTO_BYTES = 80 * 1024 * 1024 // a bigger "photo" is a scan or a TIFF: not worth the memory to decode

let worker: Worker | null | undefined
let nextId = 0
const waiting = new Map<number, (r: Previews | null) => void>()

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    if (typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') throw new Error('no worker drawing')
    worker = new Worker(new URL('./previewWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; thumb?: Blob; view?: Blob; error?: boolean }>) => {
      const done = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      done?.(e.data.error || !e.data.thumb || !e.data.view ? null : { thumb: e.data.thumb, view: e.data.view })
    }
  } catch {
    worker = null
  }
  return worker
}

async function toJpeg(source: CanvasImageSource, w: number, h: number, max: number, quality: number): Promise<Blob> {
  const size = previewSizes.fit(w, h, max)
  const canvas = document.createElement('canvas')
  canvas.width = size.w
  canvas.height = size.h
  const g = canvas.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, size.w, size.h)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', quality))
}

/** Main-thread fallback for browsers without worker drawing (older Safari). */
async function photoOnPage(file: Blob): Promise<Previews | null> {
  try {
    const bmp = await createImageBitmap(file)
    try {
      return {
        view: await toJpeg(bmp, bmp.width, bmp.height, previewSizes.view, 0.82),
        thumb: await toJpeg(bmp, bmp.width, bmp.height, previewSizes.thumb, 0.74),
      }
    } finally {
      bmp.close()
    }
  } catch {
    return null
  }
}

/** A frame from about a tenth of the way in (never the black first frame), if this browser can play the video. */
async function videoFrame(file: Blob, timeoutMs = 8000): Promise<Previews | null> {
  const url = URL.createObjectURL(file)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
      v.onloadedmetadata = () => {
        v.currentTime = Math.min(1, (v.duration || 0) * 0.1)
      }
      v.onseeked = () => {
        clearTimeout(timer)
        resolve()
      }
      v.onerror = () => {
        clearTimeout(timer)
        reject(new Error('cannot play'))
      }
      v.src = url
    })
    if (!v.videoWidth) return null
    return {
      view: await toJpeg(v, v.videoWidth, v.videoHeight, previewSizes.view, 0.8),
      thumb: await toJpeg(v, v.videoWidth, v.videoHeight, previewSizes.thumb, 0.72),
    }
  } catch {
    return null
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

/**
 * The two JPEG previews of a photo or video, made in this browser from the file being sent, or null when the
 * browser can't read it (RAW files, HEIC outside Safari, codecs it can't play). The original is never changed.
 */
export async function makePreviews(file: File): Promise<Previews | null> {
  const kind = kindOf(file.name)
  if (kind === 'video') return typeof document === 'undefined' ? null : videoFrame(file)
  if (kind !== 'photo' || file.size > MAX_PHOTO_BYTES || typeof createImageBitmap === 'undefined') return null
  const w = getWorker()
  if (!w) return photoOnPage(file)
  const id = ++nextId
  return new Promise((resolve) => {
    waiting.set(id, resolve)
    w.postMessage({ id, file })
  })
}
