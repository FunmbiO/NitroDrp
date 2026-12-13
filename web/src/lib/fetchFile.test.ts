import { describe, expect, it } from 'vitest'
import { CannotReadHere, fetchInto, HttpError, memorySink } from './fetchFile'

const bytes = (n: number, from = 0) => Uint8Array.from({ length: n }, (_, i) => (from + i) % 256)
const body = (chunks: Uint8Array[], failAfter?: number) => {
  let i = 0
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (failAfter !== undefined && i >= failAfter) return c.error(new TypeError('network dropped'))
      if (i >= chunks.length) return c.close()
      c.enqueue(chunks[i++])
    },
  })
}
const noSleep = async () => {}

describe('fetchInto', () => {
  it('reports real bytes as they arrive and returns the total', async () => {
    const seen: number[] = []
    const m = memorySink()
    const n = await fetchInto('u', m.sink, { total: 30, onBytes: (b) => seen.push(b), fetchImpl: async () => new Response(body([bytes(10), bytes(10, 10), bytes(10, 20)])) })
    expect(n).toBe(30)
    expect(seen).toEqual([10, 20, 30])
    expect(new Uint8Array(await m.toFile('x', '').arrayBuffer())).toEqual(bytes(30))
  })

  it('carries on from where it stopped with a Range request after a drop', async () => {
    const calls: (string | null)[] = []
    const m = memorySink()
    const fetchImpl = async (_: RequestInfo | URL, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null
      calls.push(range)
      if (!range) return new Response(body([bytes(10), bytes(10, 10)], 1), { status: 200 }) // drops after 10 bytes
      return new Response(body([bytes(10, 10)]), { status: 206 })
    }
    const n = await fetchInto('u', m.sink, { total: 20, fetchImpl, sleep: noSleep })
    expect(n).toBe(20)
    expect(calls).toEqual([null, 'bytes=10-'])
    expect(new Uint8Array(await m.toFile('x', '').arrayBuffer())).toEqual(bytes(20)) // byte for byte, nothing doubled
  })

  it('starts over cleanly when the server ignores the Range request', async () => {
    let n = 0
    const m = memorySink()
    const fetchImpl = async () => (++n === 1 ? new Response(body([bytes(5)], 1)) : new Response(body([bytes(8)]), { status: 200 }))
    expect(await fetchInto('u', m.sink, { total: 8, fetchImpl, sleep: noSleep })).toBe(8)
    expect((await m.toFile('x', '').arrayBuffer()).byteLength).toBe(8)
  })

  it('does not retry a link that expired or is forbidden', async () => {
    let n = 0
    const fetchImpl = async () => {
      n++
      return new Response('no', { status: 403 })
    }
    await expect(fetchInto('u', memorySink().sink, { fetchImpl, sleep: noSleep })).rejects.toBeInstanceOf(HttpError)
    expect(n).toBe(1)
  })

  it('retries server trouble a bounded number of times', async () => {
    let n = 0
    const fetchImpl = async () => {
      n++
      return new Response('busy', { status: 503 })
    }
    await expect(fetchInto('u', memorySink().sink, { fetchImpl, sleep: noSleep, attempts: 3 })).rejects.toBeInstanceOf(HttpError)
    expect(n).toBe(3)
  })

  it('says when the page cannot read the file at all, so the browser can take over', async () => {
    const fetchImpl = async () => {
      throw new TypeError('Failed to fetch')
    }
    await expect(fetchInto('u', memorySink().sink, { fetchImpl, sleep: noSleep })).rejects.toBeInstanceOf(CannotReadHere)
  })

  it('notices a download that ended early and fetches the rest', async () => {
    let n = 0
    const m = memorySink()
    const fetchImpl = async () => (++n === 1 ? new Response(body([bytes(6)])) : new Response(body([bytes(4, 6)]), { status: 206 }))
    expect(await fetchInto('u', m.sink, { total: 10, fetchImpl, sleep: noSleep })).toBe(10)
  })

  it('stops at once when cancelled', async () => {
    const ctl = new AbortController()
    ctl.abort(new DOMException('Cancelled', 'AbortError'))
    await expect(fetchInto('u', memorySink().sink, { signal: ctl.signal, fetchImpl: async () => new Response('x') })).rejects.toThrow('Cancelled')
  })
})

describe('fetchInto without a known size', () => {
  it('learns it from the response and still catches a short download', async () => {
    let n = 0
    const sizes: number[] = []
    const m = memorySink()
    const fetchImpl = async () =>
      ++n === 1
        ? new Response(new Blob([new Uint8Array(4)]).stream(), { headers: { 'Content-Length': '10' } })
        : new Response(new Uint8Array(6), { status: 206 })
    expect(await fetchInto('u', m.sink, { fetchImpl, sleep: async () => {}, onTotal: (s) => sizes.push(s) })).toBe(10)
    expect(sizes).toEqual([10])
  })
})
