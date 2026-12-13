/**
 * A counting semaphore: at most `max` jobs run at once, the rest wait their turn in order.
 * Shared by every file of an upload, so a batch of photos and one big video both keep the same number of
 * connections busy (browsers allow about six per storage host).
 */
export interface Limiter {
  run<T>(job: () => Promise<T>): Promise<T>
  readonly active: number
}

export function createLimiter(max: number): Limiter {
  let active = 0
  const waiting: (() => void)[] = []
  const release = () => {
    active--
    waiting.shift()?.()
  }
  return {
    get active() {
      return active
    },
    async run<T>(job: () => Promise<T>): Promise<T> {
      if (active >= max) await new Promise<void>((r) => waiting.push(r))
      active++
      try {
        return await job()
      } finally {
        release()
      }
    },
  }
}

/** Runs `fn` over `items` with at most `max` in flight; rejects on the first failure (the rest are left to the caller's AbortSignal). */
export async function mapLimit<T>(items: readonly T[], max: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(max, items.length) }, worker))
}
