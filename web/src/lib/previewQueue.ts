import { api } from './api'
import { kindOf } from './media'
import { makePreviews } from './previews'
import { putPreview } from './transport'

interface Job {
  token: string
  ownerKey?: string
  fileId: string
  file: File
}

/**
 * Makes and uploads previews in the background, one at a time, after the files themselves. It lives outside any
 * page, so it carries on after the link page opens. Best effort: a preview that fails just isn't shown, and
 * nothing here can hold up or break the transfer.
 */
const queue: Job[] = []
let running = false
let done = 0
let total = 0
const listeners = new Set<() => void>()
const emit = () => {
  emitSnapshot()
  listeners.forEach((l) => l())
}

let snapshot = { done, total, active: false }
const emitSnapshot = () => {
  snapshot = { done, total, active: running || queue.length > 0 }
}
/** For useSyncExternalStore: the same object until something changes. */
export const previewProgress = () => snapshot
export function onPreviewProgress(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function queuePreviews(jobs: Job[]) {
  const wanted = jobs.filter((j) => kindOf(j.file.name) === 'photo' || kindOf(j.file.name) === 'video')
  if (!wanted.length) return
  queue.push(...wanted)
  total += wanted.length
  emit()
  if (!running) void drain()
}

async function drain() {
  running = true
  while (queue.length) {
    const job = queue.shift()!
    try {
      const p = await makePreviews(job.file)
      if (p) {
        const urls = await api.beginPreview(job.token, job.fileId, job.ownerKey)
        await Promise.all([putPreview(urls.thumbUrl, p.thumb), putPreview(urls.viewUrl, p.view)])
        await api.completePreview(job.token, job.fileId, job.ownerKey)
      }
    } catch {
      /* no preview for this one; the file itself is unaffected */
    }
    done++
    emit()
  }
  running = false
  emit()
}
