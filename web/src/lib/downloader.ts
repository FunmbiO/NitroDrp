/**
 * How each download runs, chosen by what this browser can really do:
 *
 *  - Chrome/Edge on a computer: straight to a file on disk, with real progress, any size, resuming after a drop.
 *  - Android and other browsers: into the page with real progress (files up to a size the device can hold), then
 *    saved (on a phone with one tap, which phones require).
 *  - iPhone/iPad: Safari's own download, which handles big files reliably; "Save to Photos" downloads in the page
 *    and opens the share sheet, the only way a web page can reach the photo library.
 *  - Anything bigger, or storage that won't let a page read it: the browser's own downloads take over. The page
 *    says so plainly rather than drawing a progress bar it can't measure.
 */
import { CannotReadHere, diskSink, fetchInto, memorySink } from './fetchFile'
import { isInstalledOnIos, isIos, startDownload } from './download'
import { mapLimit } from './limit'
import { photoLibraryType } from './media'
import { newTransferId, progressReporter, transfers } from './transfers'

export interface Target {
  id: string
  name: string
  size: number
}
export interface Link {
  id: string
  url: string
  name: string
  size: number
}

type Picker = (o: { suggestedName?: string }) => Promise<FileSystemFileHandleLike>
interface WritableLike {
  write(d: BufferSource): Promise<void>
  seek(p: number): Promise<void>
  truncate(s: number): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}
interface FileSystemFileHandleLike {
  createWritable(): Promise<WritableLike>
  remove?(): Promise<void>
}
interface DirectoryHandleLike {
  getFileHandle(name: string, o: { create: boolean }): Promise<FileSystemFileHandleLike>
}

const nav = typeof navigator !== 'undefined' ? navigator : undefined
const ios = !!nav && isIos(nav.userAgent, nav.platform, nav.maxTouchPoints)
const mobile = ios || (!!nav && /Android/i.test(nav.userAgent))
const w = typeof window !== 'undefined' ? (window as unknown as { showSaveFilePicker?: Picker; showDirectoryPicker?: (o: { mode: 'readwrite' }) => Promise<DirectoryHandleLike> }) : {}

/** Writing straight to disk: Chromium on a computer (phones don't offer it). */
export const canSaveToDisk = () => !mobile && typeof w.showSaveFilePicker === 'function'
export const canSaveToFolder = () => !mobile && typeof w.showDirectoryPicker === 'function'
/**
 * Up to this size a download happens in the page (real progress, one click, no dialog) and is saved at the end.
 * Bigger ones go straight to disk where the browser allows it (Chrome/Edge: one Save dialog, then progress and
 * resume), or to the browser's own downloads. Tests can lower it with window.__nitrodrpMemoryLimit.
 */
export const memoryLimit = () =>
  (globalThis as { __nitrodrpMemoryLimit?: number }).__nitrodrpMemoryLimit ?? (mobile ? 400 : 1024) * 1024 * 1024

/** Can this device hand files to its share sheet (where "Save Image" / "Save Video" live)? Checked with a real test file. */
export function canShareFiles(): boolean {
  try {
    if (!nav || typeof nav.canShare !== 'function') return false
    return nav.canShare({ files: [new File([new Uint8Array(1)], 'test.jpg', { type: 'image/jpeg' })] })
  } catch {
    return false
  }
}
/** "Save to Photos" makes sense on a phone or tablet that can share files. */
export const offerPhotoSave = () => mobile && canShareFiles()

const handoffMessage = () =>
  isInstalledOnIos()
    ? "Handed to your iPhone to download. If nothing happens, open this link in Safari: installed apps can't always save big files."
    : ios
    ? "Your iPhone is downloading it. Tap the download arrow in Safari's address bar to see it, then find it in Files."
    : "Your browser is downloading it: its downloads list shows the progress. This page can't see that download."

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
const message = (e: unknown) => (e instanceof Error ? e.message : 'The download failed.')

function handOff(id: string, url: string, name: string) {
  startDownload(url, name)
  transfers.update(id, { state: 'handed-off', message: handoffMessage(), speed: null, eta: null, cancel: undefined, action: undefined })
}

/** Saves a finished in-memory file: a tap on a phone (share sheet when possible), straight away elsewhere. */
function saveFromMemory(file: File) {
  if (ios && canShareFiles()) {
    void nav!.share({ files: [file] }).catch(() => {})
    return
  }
  const url = URL.createObjectURL(file)
  startDownload(url, file.name)
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Downloads one file. Call it straight from the click: on a computer it opens the save dialog first, which only
 * works while the click is fresh.
 */
export function downloadOne(target: Target, getLink: () => Promise<Link>, kind: 'download' | 'zip' = 'download') {
  const id = newTransferId()
  const ctl = new AbortController()
  const cancel = () => ctl.abort(new DOMException('Cancelled', 'AbortError'))
  transfers.add({ id, kind, title: target.name, state: 'preparing', total: target.size || null, cancel })
  // Only big files get the Save dialog (it must open now, while the click is fresh); the rest download in the page.
  const pick = canSaveToDisk() && target.size > memoryLimit() ? w.showSaveFilePicker!({ suggestedName: target.name }) : null

  const run = async () => {
    let link: Link | null = null
    try {
      const handle = pick ? await pick : null
      link = await getLink()
      // The link says how big the file really is; that is what the bytes are checked against.
      const size = link.size || target.size
      // A zip's exact size only comes with the response (Content-Length); its files' total is just a guide.
      const exact = kind === 'zip' ? null : size || null
      let report = progressReporter(id, exact)
      if (handle) {
        const writable = await handle.createWritable()
        try {
          await fetchInto(link.url, diskSink(writable), {
            signal: ctl.signal,
            total: exact,
            onTotal: (n) => (report = progressReporter(id, n)),
            onBytes: (b) => report(b),
            onRetry: () => transfers.update(id, { state: 'retrying' }),
          })
          await writable.close()
        } catch (e) {
          await writable.abort().catch(() => {})
          if (e instanceof CannotReadHere) {
            await handle.remove?.().catch(() => {})
            return handOff(id, link.url, target.name)
          }
          throw e
        }
        const done = transfers.get(id)
        transfers.update(id, { state: 'completed', bytes: done?.total ?? done?.bytes ?? 0, speed: null, eta: null, cancel: undefined, message: 'Saved where you chose.' })
        return
      }
      // iPhone and iPad: Safari's own download (confirmed to work for big zips on real devices) rather than an
      // in-page copy held in memory. "Save to Photos" is the in-page path there, because it needs the share sheet.
      if (ios || !size || size > memoryLimit()) return handOff(id, link.url, target.name)
      const mem = memorySink()
      try {
        await fetchInto(link.url, mem.sink, { signal: ctl.signal, total: exact, onTotal: (n) => (report = progressReporter(id, n)), onBytes: (b) => report(b), onRetry: () => transfers.update(id, { state: 'retrying' }) })
      } catch (e) {
        if (e instanceof CannotReadHere) return handOff(id, link.url, target.name)
        throw e
      }
      const file = mem.toFile(target.name, kind === 'zip' ? 'application/zip' : photoLibraryType(target.name) ?? 'application/octet-stream')
      if (mobile) {
        // A phone needs a tap to save; the download itself is done.
        transfers.update(id, { state: 'ready', bytes: file.size, speed: null, eta: null, cancel: undefined, message: 'Downloaded. Tap Save to keep it.', action: { label: 'Save', run: () => {
          saveFromMemory(file)
          transfers.update(id, { state: 'completed', action: undefined, message: ios ? 'Choose where to keep it in the sheet (Save to Files, or Save Image / Save Video).' : 'Saved to your downloads.' })
        } } })
      } else {
        saveFromMemory(file)
        transfers.update(id, { state: 'completed', bytes: file.size, total: file.size, speed: null, eta: null, cancel: undefined, message: 'Downloaded and handed to your browser to save.' })
      }
    } catch (e) {
      if (isAbort(e)) {
        if (!link && pick) return transfers.remove(id) // closed the save dialog: nothing happened
        return transfers.update(id, { state: 'cancelled', cancel: undefined, speed: null, eta: null, message: 'Cancelled.' })
      }
      transfers.update(id, { state: 'failed', cancel: undefined, speed: null, eta: null, message: message(e), retry: () => {
        transfers.remove(id)
        downloadOne(target, getLink, kind)
      } })
    }
  }
  void run()
  return id
}

/** Several files into a folder the person picks (Chrome/Edge on a computer), three at a time, each resumable. */
export function saveAllToFolder(title: string, targets: Target[], getLinks: () => Promise<Link[]>) {
  const id = newTransferId()
  const ctl = new AbortController()
  const total = targets.reduce((a, t) => a + t.size, 0)
  transfers.add({ id, kind: 'folder', title, state: 'preparing', total, files: { done: 0, total: targets.length }, cancel: () => ctl.abort(new DOMException('Cancelled', 'AbortError')) })
  const pick = w.showDirectoryPicker!({ mode: 'readwrite' })

  const run = async (only?: Set<string>) => {
    let started = false
    try {
      const dir = await pick
      const links = (await getLinks()).filter((l) => !only || only.has(l.id))
      started = true
      const report = progressReporter(id, total)
      const got = new Map<string, number>()
      let done = targets.length - links.length
      const failed: string[] = []
      const used = new Set<string>()
      const unique = (name: string) => {
        let n = name
        for (let i = 2; used.has(n.toLowerCase()); i++) n = name.replace(/(\.[^.]*)?$/, ` (${i})$1`)
        used.add(n.toLowerCase())
        return n
      }
      await mapLimit(links, 3, async (l) => {
        ctl.signal.throwIfAborted()
        try {
          const handle = await dir.getFileHandle(unique(l.name), { create: true })
          const writable = await handle.createWritable()
          try {
            await fetchInto(l.url, diskSink(writable), {
              signal: ctl.signal,
              total: l.size,
              onBytes: (b) => {
                got.set(l.id, b)
                report([...got.values()].reduce((a, x) => a + x, 0), { current: l.name, files: { done, total: targets.length } })
              },
            })
            await writable.close()
          } catch (e) {
            await writable.abort().catch(() => {})
            throw e
          }
        } catch (e) {
          if (ctl.signal.aborted) throw e
          failed.push(l.id)
        }
        done++
      })
      transfers.update(id, failed.length
        ? { state: 'failed', speed: null, eta: null, cancel: undefined, files: { done: done - failed.length, total: targets.length }, message: `${failed.length} file${failed.length === 1 ? '' : 's'} didn't download. The rest are in the folder.`, retry: () => {
            transfers.update(id, { state: 'preparing', retry: undefined, message: undefined })
            void run(new Set(failed))
          } }
        : { state: 'completed', bytes: total, speed: null, eta: null, cancel: undefined, current: undefined, files: { done: targets.length, total: targets.length }, message: 'Everything is in the folder you chose.' })
    } catch (e) {
      if (isAbort(e)) return started ? transfers.update(id, { state: 'cancelled', cancel: undefined, message: 'Cancelled. Finished files stay in the folder.' }) : transfers.remove(id)
      transfers.update(id, { state: 'failed', cancel: undefined, message: message(e) })
    }
  }
  void run()
  return id
}

/**
 * Photos and videos to the phone's photo library, through the share sheet ("Save Image" / "Save Video").
 * Two taps by design: the first downloads them into the page (with progress), the second opens the sheet, because
 * phones only open it straight from a tap, and the download takes longer than a tap stays fresh.
 */
export const PHOTO_BATCH = { files: 20, bytes: 400 * 1024 * 1024 }

export function saveToPhotos(targets: Target[], getLinks: () => Promise<Link[]>) {
  const id = newTransferId()
  const ctl = new AbortController()
  const total = targets.reduce((a, t) => a + t.size, 0)
  const title = targets.length === 1 ? targets[0].name : `${targets.length} photos and videos`
  transfers.add({ id, kind: 'save', title, state: 'preparing', total, files: { done: 0, total: targets.length }, cancel: () => ctl.abort(new DOMException('Cancelled', 'AbortError')) })

  const run = async () => {
    try {
      const wanted = new Set(targets.map((t) => t.id))
      const links = (await getLinks()).filter((l) => wanted.has(l.id))
      const report = progressReporter(id, links.reduce((a, l) => a + l.size, 0))
      const files: File[] = []
      let before = 0
      for (const [i, l] of links.entries()) {
        const mem = memorySink()
        await fetchInto(l.url, mem.sink, { signal: ctl.signal, total: l.size, onBytes: (b) => report(before + b, { current: l.name, files: { done: i, total: links.length } }) })
        before += l.size
        files.push(mem.toFile(l.name, photoLibraryType(l.name) ?? 'application/octet-stream'))
      }
      const share = () => {
        nav!.share({ files }).then(
          () => transfers.update(id, { state: 'completed', action: undefined, message: 'Done. If you chose Save Image or Save Video, they are in Photos.' }),
          (e) => {
            if (!isAbort(e)) transfers.update(id, { state: 'failed', action: undefined, message: "Your phone couldn't open the share sheet for these. Use Download instead." })
          },
        )
      }
      transfers.update(id, { state: 'ready', bytes: total, speed: null, eta: null, cancel: undefined, current: undefined, files: { done: files.length, total: files.length },
        message: 'Ready. Tap Save to Photos, then choose Save Image or Save Video.', action: { label: 'Save to Photos', run: share } })
    } catch (e) {
      if (isAbort(e)) return transfers.update(id, { state: 'cancelled', cancel: undefined, message: 'Cancelled.' })
      transfers.update(id, { state: 'failed', cancel: undefined, message: e instanceof CannotReadHere ? "Your phone couldn't read these files from storage. Use Download instead." : message(e),
        retry: () => {
          transfers.remove(id)
          saveToPhotos(targets, getLinks)
        } })
    }
  }
  void run()
  return id
}

/** The whole link as one zip, streamed by the server. To disk with progress where possible, otherwise the browser's own download. */
export function downloadZip(fileName: string, totalHint: number, getUrl: () => Promise<string>) {
  // The zip is a little bigger than its files (headers); the server's Content-Length gives the exact size.
  if (!ios && (canSaveToDisk() || totalHint <= memoryLimit()))
    return downloadOne({ id: 'zip', name: fileName, size: totalHint }, async () => ({ id: 'zip', name: fileName, size: 0, url: await getUrl() }), 'zip')
  const id = newTransferId()
  transfers.add({ id, kind: 'zip', title: fileName, state: 'preparing', total: null, message: 'Preparing the zip…' })
  getUrl().then(
    (url) => handOff(id, url, fileName),
    (e) => transfers.update(id, { state: 'failed', message: message(e) }),
  )
  return id
}
