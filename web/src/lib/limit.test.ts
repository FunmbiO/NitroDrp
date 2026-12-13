import { describe, expect, it } from 'vitest'
import { createLimiter, mapLimit } from './limit'
import { createMeter, formatEta, formatSpeed } from './meter'

const tick = () => new Promise((r) => setTimeout(r, 1))

describe('limiter', () => {
  it('never runs more than max at once, and runs everything', async () => {
    const lim = createLimiter(3)
    let now = 0
    let peak = 0
    const done: number[] = []
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        lim.run(async () => {
          now++
          peak = Math.max(peak, now)
          await tick()
          now--
          done.push(i)
        }),
      ),
    )
    expect(peak).toBe(3)
    expect(done).toHaveLength(20)
    expect(lim.active).toBe(0)
  })

  it('frees its slot when a job fails', async () => {
    const lim = createLimiter(1)
    await expect(lim.run(async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(await lim.run(async () => 5)).toBe(5)
  })

  it('mapLimit visits each item once with bounded concurrency, and stops on a failure', async () => {
    let running = 0
    let peak = 0
    const seen: number[] = []
    await mapLimit([1, 2, 3, 4, 5, 6, 7], 2, async (x) => {
      running++
      peak = Math.max(peak, running)
      await tick()
      seen.push(x)
      running--
    })
    expect(peak).toBe(2)
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
    await expect(mapLimit([1, 2, 3], 1, async (x) => { if (x === 2) throw new Error('bad') })).rejects.toThrow('bad')
  })
})

describe('meter', () => {
  it('measures nothing until two samples far enough apart', () => {
    const m = createMeter()
    m.sample(0, 0)
    expect(m.speed).toBeNull()
    m.sample(1000, 100) // too soon to count
    expect(m.speed).toBeNull()
    m.sample(1_000_000, 1000)
    expect(m.speed).toBe(1_000_000)
    expect(m.eta(3_000_000)).toBe(2)
  })

  it('smooths sudden changes instead of jumping', () => {
    const m = createMeter({ smoothing: 0.5 })
    m.sample(0, 0)
    m.sample(1_000_000, 1000) // 1 MB/s
    m.sample(11_000_000, 2000) // a burst of 10 MB/s
    expect(m.speed).toBe(5_500_000)
  })

  it('never says time left when nothing is moving', () => {
    const m = createMeter()
    m.sample(500, 0)
    m.sample(500, 1000)
    expect(m.speed).toBe(0)
    expect(m.eta(1000)).toBeNull()
  })

  it('formats speeds and times like a person would say them', () => {
    expect(formatSpeed(84_000_000)).toBe('84 MB/s')
    expect(formatSpeed(1_250_000)).toBe('1.3 MB/s')
    expect(formatSpeed(512)).toBe('512 B/s')
    expect(formatEta(3)).toBe('a few seconds left')
    expect(formatEta(41)).toBe('about 40 seconds left')
    expect(formatEta(180)).toBe('about 3 minutes left')
    expect(formatEta(4800)).toBe('about 1 hour 20 min left')
  })
})
