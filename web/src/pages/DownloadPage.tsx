import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type ShareFileView, type ShareView } from '../lib/api'
import { formatBytes, formatExpiry } from '../lib/format'
import { MAX_PASSWORD } from '../lib/validate'
import { canSaveToFolder, downloadOne, downloadZip, offerPhotoSave, PHOTO_BATCH, saveAllToFolder, saveToPhotos, type Link as FileLink } from '../lib/downloader'
import { extOf, kindOf, photoLibraryType } from '../lib/media'
import { CheckIcon, DownloadIcon, FileIcon, FolderIcon, PhotoIcon, PlayIcon, ShareIcon, VideoIcon } from '../components/Icons'
import { Viewer } from '../components/Viewer'
import { PixelLoader } from '../loader/PixelLoader'
import { useMinimumLoading } from '../loader/useMinimumLoading'

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; share: ShareView }
  | { kind: 'gone'; message: string }

const visual = (f: ShareFileView) => {
  const k = f.kind ?? kindOf(f.name)
  return k === 'photo' || k === 'raw' || k === 'video'
}
const forPhotos = (f: ShareFileView) => photoLibraryType(f.name) !== null

export function DownloadPage() {
  const { token = '' } = useParams()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [password, setPassword] = useState('')
  const [unlocked, setUnlocked] = useState<ShareView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [viewing, setViewing] = useState<number | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const holdLoader = useMinimumLoading(state.kind === 'loading') // once shown, the animation gets a moment even if the link is ready
  const photoSave = useMemo(offerPhotoSave, [])
  const folderSave = useMemo(canSaveToFolder, [])

  useEffect(() => {
    api.getShare(token).then(
      (share) => setState({ kind: 'ready', share }),
      (e: ApiError) => setState({ kind: 'gone', message: e.status === 404 ? "This link doesn't exist." : e.message }),
    )
  }, [token])

  // Thumbnails are made by the sender's browser just after the link goes live. Someone opening it in that minute
  // gets them on a quiet re-check or three, instead of icons for good.
  const waitingForPreviews = state.kind === 'ready' && !unlocked && (state.share.files ?? []).some((f) => (f.kind === 'photo' || f.kind === 'video') && !f.thumb)
  useEffect(() => {
    if (!waitingForPreviews) return
    const timers = [6000, 20000, 60000].map((ms) =>
      setTimeout(() => api.getShare(token).then((s) => setState((cur) => (cur.kind === 'ready' ? { kind: 'ready', share: s } : cur)), () => {}), ms),
    )
    return () => timers.forEach(clearTimeout)
  }, [waitingForPreviews, token])

  const base = state.kind === 'ready' ? (unlocked ?? state.share) : null
  const files = base?.files ?? null
  const media = useMemo(() => (files ?? []).filter(visual), [files])
  const others = useMemo(() => (files ?? []).filter((f) => !visual(f)), [files])

  if (state.kind === 'loading' || holdLoader) return <main className="page narrow"><PixelLoader /></main>
  if (state.kind === 'gone') {
    return (
      <main className="page narrow">
        <div className="card roomy">
          <h1 className="sm">This link is <mark>gone</mark></h1>
          <p className="muted" style={{ margin: 0 }}>{state.message} Ask the sender for a new one.</p>
          <p style={{ margin: '16px 0 0' }}><Link to="/open">Pasted the wrong link? Try another</Link></p>
        </div>
      </main>
    )
  }

  // Files come from the unlocked view (if any); the counter always comes from the latest fetch.
  const share: ShareView = { ...(unlocked ?? state.share), downloadsRemaining: state.share.downloadsRemaining }
  const exhausted = share.downloadsRemaining === 0
  const pw = password || undefined

  /** Re-read the public view so "N downloads left" stays honest after each download. */
  function refresh() {
    api.getShare(token).then(
      (s) => setState({ kind: 'ready', share: s }),
      (e) => {
        if (e instanceof ApiError && e.code === 'limit_reached')
          setState((cur) => (cur.kind === 'ready' ? { kind: 'ready', share: { ...cur.share, downloadsRemaining: 0 } } : cur))
      },
    )
  }

  async function unlock(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      setUnlocked(await api.unlock(token, password))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlock.')
    } finally {
      setBusy(false)
    }
  }

  // Each of these counts as one download on the server (the same as before), then refreshes the counter.
  const linkFor = (f: ShareFileView) => async (): Promise<FileLink> => {
    try {
      const [l] = await api.download(token, pw, f.id)
      return l
    } finally {
      refresh()
    }
  }
  const allLinks = async (): Promise<FileLink[]> => {
    try {
      return await api.download(token, pw)
    } finally {
      refresh()
    }
  }
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Download failed.')

  const downloadFile = (f: ShareFileView) => {
    setError('')
    downloadOne({ id: f.id, name: f.name, size: f.size }, linkFor(f))
  }
  const downloadAll = () => {
    setError('')
    if (share.fileCount <= 1 && files?.[0]) return downloadFile(files[0])
    if (share.fileCount <= 1) {
      // a protected single file before unlocking can't happen (the button is behind the form); fall back to the API
      return void allLinks().then(([l]) => l && downloadOne({ id: l.id, name: l.name, size: l.size }, async () => l), fail)
    }
    downloadZip(`${share.senderName} files.zip`, share.totalSize, async () => {
      try {
        return (await api.zipLink(token, pw)).url
      } finally {
        refresh()
      }
    })
  }
  const toFolder = () => files && saveAllToFolder(`${share.fileCount} files`, files.map((f) => ({ id: f.id, name: f.name, size: f.size })), allLinks)

  const photoTargets = (list: ShareFileView[]) => list.filter(forPhotos).map((f) => ({ id: f.id, name: f.name, size: f.size }))
  const savePhotos = (list: ShareFileView[]) => {
    setError('')
    const targets = photoTargets(list)
    const bytes = targets.reduce((a, t) => a + t.size, 0)
    if (!targets.length) return
    if (targets.length > PHOTO_BATCH.files || bytes > PHOTO_BATCH.bytes)
      return setError(`That's a lot to hold at once on a phone. Save up to ${PHOTO_BATCH.files} at a time (and under ${formatBytes(PHOTO_BATCH.bytes)}), or use Download all.`)
    // one file: count it like a single download; several: one "download all" count
    saveToPhotos(targets, targets.length === 1 ? async () => [await linkFor(list.find((f) => f.id === targets[0].id)!)()] : allLinks)
    setSelecting(false)
    setSelected(new Set())
  }
  const toggle = (id: string) => setSelected((cur) => {
    const n = new Set(cur)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  const savable = media.filter(forPhotos)
  const chosen = media.filter((f) => selected.has(f.id))
  const allFitOnPhone = savable.length > 0 && savable.length <= PHOTO_BATCH.files && savable.reduce((a, f) => a + f.size, 0) <= PHOTO_BATCH.bytes
  const videos = media.filter((f) => (f.kind ?? kindOf(f.name)) === 'video').length
  const photos = media.length - videos
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  const counts = [photos && plural(photos, 'photo'), videos && plural(videos, 'video'), others.length && plural(others.length, 'other file')].filter(Boolean).join(', ')

  return (
    <main className={`page dl-page${files && media.length ? ' wide' : ' narrow'}`}>
      <div className="card roomy dl-head" style={{ gap: 22 }}>
        <div className="stack" style={{ gap: 8 }}>
          <h1 className="sm">
            {share.senderName} sent you <mark>{share.fileCount} file{share.fileCount === 1 ? '' : 's'}</mark>
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            {formatBytes(share.totalSize)} total{counts ? ` · ${counts}` : ''} · link expires {formatExpiry(share.expiresAt)}
            {share.downloadsRemaining !== null && ` · ${share.downloadsRemaining} download${share.downloadsRemaining === 1 ? '' : 's'} left`}
          </p>
        </div>

        {share.passwordRequired && !files ? (
          <form className="stack" onSubmit={unlock}>
            <div className="field">
              <label htmlFor="pw">Password</label>
              <input id="pw" className="input big" type="password" autoFocus autoComplete="off" maxLength={MAX_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button type="submit" className="btn big" disabled={busy || !password}>Unlock files</button>
          </form>
        ) : (
          <>
            <div className="dl-actions">
              <button type="button" className="btn big" disabled={exhausted} onClick={downloadAll}>
                <DownloadIcon />
                {share.fileCount > 1 ? 'Download all as .zip' : 'Download'}
              </button>
              {photoSave && allFitOnPhone && savable.length > 1 && (
                <button type="button" className="btn big outline" disabled={exhausted} onClick={() => savePhotos(savable)}>
                  <ShareIcon /> Save all to Photos
                </button>
              )}
              {folderSave && share.fileCount > 1 && files && (
                <button type="button" className="link-btn icon-link" disabled={exhausted} onClick={toFolder}><FolderIcon /> Save to a folder instead</button>
              )}
            </div>
            {exhausted && <p className="error" role="status">This link has reached its download limit.</p>}
            {error && <p className="error" role="alert">{error}</p>}
          </>
        )}
      </div>

      {files && media.length > 0 && (
        <section className="gallery-wrap" aria-label="Photos and videos">
          <div className="gallery-head">
            <h2 className="group-title" style={{ margin: 0 }}>Photos and videos</h2>
            {photoSave && savable.length > 0 && (
              <button type="button" className="link-btn" onClick={() => { setSelecting((s) => !s); setSelected(new Set()) }}>{selecting ? 'Cancel' : 'Select'}</button>
            )}
          </div>
          <ul className="gallery">
            {media.map((f, i) => {
              const k = f.kind ?? kindOf(f.name)
              const on = selected.has(f.id)
              const canPick = selecting && forPhotos(f)
              return (
                <li key={f.id} className={`tile${on ? ' on' : ''}${selecting && !forPhotos(f) ? ' dim' : ''}`}>
                  <button
                    type="button"
                    className="tile-btn"
                    aria-label={canPick ? `${on ? 'Unselect' : 'Select'} ${f.name}` : `View ${f.name}`}
                    aria-pressed={canPick ? on : undefined}
                    disabled={selecting && !forPhotos(f)}
                    onClick={() => (canPick ? toggle(f.id) : setViewing(i))}
                  >
                    {f.thumb ? (
                      <img src={f.thumb} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="tile-none">{k === 'video' ? <VideoIcon size={30} /> : <PhotoIcon size={30} />}<span>.{extOf(f.name)}</span></span>
                    )}
                    {k === 'video' && <span className="tile-play"><PlayIcon size={22} /></span>}
                    {canPick && <span className="tile-check" aria-hidden="true">{on && <CheckIcon size={16} />}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {files && others.length > 0 && (
        <section aria-label={media.length ? 'Other files' : 'Files'}>
          {media.length > 0 && <h2 className="group-title" style={{ margin: '0 0 12px' }}>Other files</h2>}
          <div className="dl-list">
            {others.map((f) => (
              <div className="dl-row" key={f.id}>
                <FileIcon />
                <div className="body">
                  <span className="name">{f.name}</span>
                  <span className="meta">{formatBytes(f.size)}</span>
                </div>
                <button type="button" className="icon-btn lime" disabled={exhausted} aria-label={`Download ${f.name}`} onClick={() => downloadFile(f)}>
                  <DownloadIcon size={22} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <p className="note">Files are deleted automatically when the link expires.</p>

      {selecting && (
        <div className="sticky-bar" role="region" aria-label="Selected">
          <span>{chosen.length ? `${chosen.length} selected · ${formatBytes(chosen.reduce((a, f) => a + f.size, 0))}` : 'Tap photos and videos to choose'}</span>
          <button type="button" className="btn" disabled={!chosen.length || exhausted} onClick={() => savePhotos(chosen)}><ShareIcon /> Save to Photos</button>
        </div>
      )}

      {viewing !== null && media[viewing] && (
        <Viewer
          files={media}
          index={viewing}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
          onDownload={downloadFile}
          onSavePhoto={photoSave ? (f) => savePhotos([f]) : undefined}
          canSavePhoto={forPhotos}
          disabled={exhausted}
        />
      )}
    </main>
  )
}
