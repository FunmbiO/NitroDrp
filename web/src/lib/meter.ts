/**
 * Speed and time left, from real byte counts. The speed is smoothed (an exponential moving average over samples
 * at least ~400 ms apart) so the numbers don't jitter, and nothing is shown until there is a real measurement.
 */
export interface Meter {
  /** Record the total bytes moved so far, at time `now` (ms). */
  sample(bytes: number, now?: number): void
  /** Bytes per second, or null until measured. */
  readonly speed: number | null
  /** Seconds left for `total`, or null when it can't honestly be said yet. */
  eta(total: number): number | null
  readonly bytes: number
}

export function createMeter(opts: { minIntervalMs?: number; smoothing?: number; now?: () => number } = {}): Meter {
  const { minIntervalMs = 400, smoothing = 0.3 } = opts
  const clock = opts.now ?? (() => performance.now())
  let lastT: number | null = null
  let lastB = 0
  let bytes = 0
  let speed: number | null = null
  return {
    sample(b: number, now = clock()) {
      bytes = b
      if (lastT === null) {
        lastT = now
        lastB = b
        return
      }
      const dt = now - lastT
      if (dt < minIntervalMs) return
      const instant = Math.max(0, ((b - lastB) * 1000) / dt)
      speed = speed === null ? instant : speed + smoothing * (instant - speed)
      lastT = now
      lastB = b
    },
    get speed() {
      return speed
    },
    get bytes() {
      return bytes
    },
    eta(total: number) {
      if (speed === null || speed <= 0) return null
      return Math.max(0, (total - bytes) / speed)
    },
  }
}

/** "84 MB/s" */
export function formatSpeed(bytesPerSecond: number): string {
  if (bytesPerSecond < 1000) return `${Math.round(bytesPerSecond)} B/s`
  const units = ['KB/s', 'MB/s', 'GB/s']
  let v = bytesPerSecond / 1000
  let i = 0
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000
    i++
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`
}

/** "about 41 seconds left", "about 3 minutes left", "about 1 hour 20 minutes left" */
export function formatEta(seconds: number): string {
  if (seconds < 5) return 'a few seconds left'
  if (seconds < 60) return `about ${Math.round(seconds / 5) * 5} seconds left`
  const m = Math.round(seconds / 60)
  if (m < 60) return `about ${m} minute${m === 1 ? '' : 's'} left`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return `about ${h} hour${h === 1 ? '' : 's'}${rest ? ` ${rest} min` : ''} left`
}
