/**
 * Every download and photo save in one place, with an explicit state, so the page and the activity panel show the
 * same truth. Byte counts come from the network; nothing here is estimated from elapsed time.
 */
import { createMeter } from './meter'

export type TransferState =
  | 'preparing'   // getting the link ready (and, for a zip, the server is assembling it)
  | 'transferring'
  | 'retrying'
  | 'ready'       // in this browser, waiting for one tap to save (phones need that tap)
  | 'handed-off'  // the browser's own downloads took over: this page can't see its progress
  | 'completed'
  | 'cancelled'
  | 'failed'

export interface Transfer {
  id: string
  kind: 'download' | 'zip' | 'folder' | 'save'
  title: string
  state: TransferState
  bytes: number
  total: number | null
  files?: { done: number; total: number }
  current?: string
  speed: number | null
  eta: number | null
  message?: string
  /** The one tap a phone needs at the end (save the file, or open the share sheet). */
  action?: { label: string; run: () => void }
  retry?: () => void
  cancel?: () => void
}

type Listener = () => void
let list: Transfer[] = []
const listeners = new Set<Listener>()
const emit = () => listeners.forEach((l) => l())

export const transfers = {
  snapshot: () => list,
  subscribe(l: Listener) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
  add(t: Omit<Transfer, 'bytes' | 'speed' | 'eta'> & Partial<Pick<Transfer, 'bytes'>>): string {
    // Finished entries make way for new ones: the panel shows what's happening now, not a history.
    const keep = list.filter((x) => !['completed', 'cancelled', 'handed-off'].includes(x.state)).slice(-7)
    list = [...keep, { bytes: 0, speed: null, eta: null, ...t }]
    emit()
    return t.id
  },
  update(id: string, patch: Partial<Transfer>) {
    let changed = false
    list = list.map((t) => {
      if (t.id !== id) return t
      changed = true
      return { ...t, ...patch }
    })
    if (changed) emit()
  },
  remove(id: string) {
    list = list.filter((t) => t.id !== id)
    emit()
  },
  get: (id: string) => list.find((t) => t.id === id),
}

let seq = 0
export const newTransferId = () => `t${Date.now().toString(36)}${(++seq).toString(36)}`

/** Live progress for one transfer: real bytes in, smoothed speed and time left out, at most ~4 updates a second. */
export function progressReporter(id: string, total: number | null) {
  const meter = createMeter()
  let last = 0
  return (bytes: number, extra: Partial<Transfer> = {}) => {
    const now = performance.now()
    meter.sample(bytes, now)
    if (now - last < 250 && bytes !== total) return
    last = now
    transfers.update(id, { state: 'transferring', bytes, total, speed: meter.speed, eta: total ? meter.eta(total) : null, ...extra })
  }
}
