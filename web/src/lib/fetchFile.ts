/**
 * Reads a file from storage with real byte progress, into a "sink" (a file on disk, or memory). If the connection
 * drops it carries on from where it stopped (an HTTP Range request) instead of starting again, a few times, with
 * backoff. Permanent answers (an expired or forbidden link) are not retried.
 */
export interface Sink {
  write(chunk: Uint8Array): Promise<void> | void
  /** The server ignored the Range request: throw away what was written and start from zero. */
  reset(): Promise<void> | void
}

export class HttpError extends Error {
  constructor(public status: number) {
    super(status === 403 ? 'This download link expired. Start the download again.' : status === 404 ? 'That file is no longer available.' : `The download failed (${status}).`)
  }
}

/** The very first request failed before any answer: usually storage that won't let a page read it (CORS). */
export class CannotReadHere extends Error {}

export interface FetchOptions {
  signal?: AbortSignal
  total?: number | null
  onBytes?: (bytes: number) => void
  /** The size from the response, when the caller didn't know it (a zip the server is building). */
  onTotal?: (bytes: number) => void
  onRetry?: (attempt: number, err: unknown) => void
  attempts?: number
  sleep?: (ms: number) => Promise<void>
  fetchImpl?: typeof fetch
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function fetchInto(url: string, sink: Sink, o: FetchOptions = {}): Promise<number> {
  const { attempts = 5, sleep = wait, signal } = o
  const doFetch = o.fetchImpl ?? fetch
  let written = 0
  let answered = false
  let expected = o.total ?? null
  for (let attempt = 1; ; attempt++) {
    try {
      signal?.throwIfAborted()
      const res = await doFetch(url, { signal, cache: 'no-store', headers: written > 0 ? { Range: `bytes=${written}-` } : undefined })
      answered = true
      if (!res.ok) throw new HttpError(res.status)
      if (expected === null && res.status === 200 && res.headers.get('Content-Length')) {
        expected = Number(res.headers.get('Content-Length'))
        o.onTotal?.(expected)
      }
      if (written > 0 && res.status !== 206) {
        await sink.reset() // no resume support here: start this file over
        written = 0
      }
      if (!res.body) throw new Error('The download had no body.')
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        await sink.write(value)
        written += value.length
        o.onBytes?.(written)
      }
      if (expected !== null && written !== expected) throw new Error(`The download stopped early (${written} of ${expected} bytes).`)
      return written
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err
      if (err instanceof HttpError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) throw err
      if (!answered && err instanceof TypeError) throw new CannotReadHere(err.message)
      if (attempt >= attempts) throw err
      o.onRetry?.(attempt, err)
      await sleep(Math.min(1000 * 2 ** (attempt - 1), 15000))
    }
  }
}

/** Collects the bytes in memory (a phone, or a browser that can't write to disk), as a File at the end. */
export function memorySink() {
  let chunks: Uint8Array[] = []
  return {
    sink: {
      write(c: Uint8Array) {
        chunks.push(c)
      },
      reset() {
        chunks = []
      },
    } satisfies Sink,
    toFile: (name: string, type: string) => new File(chunks as BlobPart[], name, { type }),
  }
}

/** Writes straight to a file the person chose on disk (Chromium's File System Access): no size limit, no memory. */
export function diskSink(w: { write(d: BufferSource): Promise<void>; seek(p: number): Promise<void>; truncate(s: number): Promise<void> }): Sink {
  return {
    write: (c) => w.write(c as BufferSource),
    async reset() {
      await w.truncate(0)
      await w.seek(0)
    },
  }
}
