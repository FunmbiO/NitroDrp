import { useEffect, useRef, useState } from 'react'
import { createLimiter, mapLimit } from '../lib/limit'
import { createMeter, formatEta, formatSpeed } from '../lib/meter'
import { kindOf } from '../lib/media'
import { queuePreviews } from '../lib/previewQueue'
import { useNavigate } from 'react-router-dom'
import { api, ApiError, type AppConfig, type EmailResponse } from '../lib/api'
import { EmailFields, draftProblem, emptyDraft, recipientsOf, type EmailDraft } from '../components/EmailFields'
import { EmailSent } from '../celebrate/EmailSent'
import { checkDownloadLimit, checkFiles, checkPassword, MAX_PASSWORD, MAX_SECRET } from '../lib/validate'
import { formatBytes } from '../lib/format'
import { matchFiles, sigOf } from '../lib/resume'
import { addRecent, clearPending, getApiKey, getPending, savePending, setApiKey, type PendingUpload } from '../lib/storage'
import { DEMO } from '../lib/config'
import { useAuth } from '../lib/auth'
import { HeroScene } from '../loader/HeroScene'
import { EMBED } from '../lib/config'
import { putPart } from '../lib/transport'
import { uploadParts, type UploadedPart } from '../lib/upload'
import { CheckIcon, CloseIcon, FileIcon, FolderIcon, PhotoIcon, UploadIcon, VideoIcon } from '../components/Icons'

interface Item {
  file: File
  uploaded: number
  done: boolean
}

/** What to upload for one selected file, whether the share is brand new or being resumed. */
interface FilePlan {
  id: string
  size: number
  partCount: number
  complete: boolean
  parts: UploadedPart[]
}

/** Parts in flight across the whole upload: about what a browser allows per storage host. */
const PARTS_IN_FLIGHT = 6
/** Files started side by side: small photos finish in one part, so this is what keeps a batch moving. */
const FILES_IN_FLIGHT = 6

/** Touch screens get "choose" wording; dragging files is a desktop thing. */
const TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
/** Picking a whole folder: desktop browsers. */
const FOLDERS = typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input') && !TOUCH

const KindIcon = ({ name }: { name: string }) => {
  const k = kindOf(name)
  return k === 'photo' || k === 'raw' ? <PhotoIcon /> : k === 'video' ? <VideoIcon /> : <FileIcon />
}

const EXPIRY = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
]

export function UploadPage() {
  const nav = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  // On a phone the options and the send button sit below the file list; a bar along the bottom keeps them in reach
  // whenever the real button is off screen.
  const sendArea = useRef<HTMLDivElement>(null)
  const [sendVisible, setSendVisible] = useState(true)
  useEffect(() => {
    const el = sendArea.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setSendVisible(e.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])
  const [stats, setStats] = useState<{ bytes: number; speed: number | null; eta: number | null; filesDone: number } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const cancelled = useRef(false)
  const [items, setItems] = useState<Item[]>([])
  const [over, setOver] = useState(false)
  const [days, setDays] = useState(7)
  const [usePw, setUsePw] = useState(false)
  const [password, setPassword] = useState('')
  const [limit, setLimit] = useState('')
  const { signedIn } = useAuth()
  const [apiKey, setKey] = useState(DEMO ? 'demo' : getApiKey())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<PendingUpload | null>(getPending)
  const [config, setConfig] = useState<AppConfig | null>(null)
  // The "email sent" animation plays before the next page, and the upload waits for it to finish (or be skipped).
  const [celebration, setCelebration] = useState<{ sent: number; total: number; done: () => void } | null>(null)
  const celebrate = (sent: number, total: number) => new Promise<void>((resolve) => setCelebration({ sent, total, done: resolve }))
  const [useEmail, setUseEmail] = useState(false)
  const [draft, setDraft] = useState<EmailDraft>(emptyDraft)
  useEffect(() => {
    // Email is optional on the server; the section only shows when it is set up. A failed lookup just hides it.
    api.getConfig().then(setConfig, () => setConfig(null))
  }, [])
  const [pwTouched, setPwTouched] = useState(false)

  // While uploading: ask before the tab is closed, and keep a phone's screen awake (a locked phone suspends the page).
  useEffect(() => {
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    let lock: { release(): Promise<void> } | null = null
    const wake = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock
    const take = () => void wake?.request('screen').then((l) => (lock = l), () => {})
    take()
    const again = () => document.visibilityState === 'visible' && take() // the lock lapses when the page is hidden
    document.addEventListener('visibilitychange', again)
    return () => {
      removeEventListener('beforeunload', warn)
      document.removeEventListener('visibilitychange', again)
      void lock?.release().catch(() => {})
    }
  }, [busy])
  const limitCheck = checkDownloadLimit(limit)
  const pwError = usePw ? checkPassword(password, pwTouched || password.length > 0) : ''
  const fileChecks = checkFiles(items.map((i) => ({ name: i.file.name, size: i.file.size })), config?.limits)
  const fileProblem = fileChecks.general !== '' || fileChecks.perFile.some((p) => p !== '')
  const emailing = useEmail && !!config?.emailEnabled
  const emailProblem = emailing
    ? recipientsOf(draft).length === 0
      ? 'Add at least one email address, or turn off sending by email.'
      : draftProblem(draft, config?.maxRecipientsPerRequest ?? 10)
    : ''

  // Resuming = the user re-picked exactly the files of an unfinished upload.
  const resumeMap = pending ? matchFiles(pending.files, items.map((i) => sigOf(i.file))) : null
  const resuming = resumeMap !== null
  const locked = busy || resuming

  const total = items.reduce((a, i) => a + i.file.size, 0)

  const addFiles = (list: FileList | null) => {
    if (!list || busy) return
    const fresh = [...list].map((file) => ({ file, uploaded: 0, done: false }))
    setItems((cur) => [...cur, ...fresh])
  }
  /** A folder picker made on the spot, so the page has one file input (and one obvious "choose files" control). */
  const pickFolder = () => {
    const el = document.createElement('input')
    el.type = 'file'
    el.multiple = true
    el.setAttribute('webkitdirectory', '')
    el.onchange = () => addFiles(el.files)
    el.click()
  }
  const patch = (index: number, p: Partial<Item>) => setItems((cur) => cur.map((it, i) => (i === index ? { ...it, ...p } : it)))

  async function discardPending() {
    if (pending) await api.deleteShare(pending.token, pending.ownerKey).catch(() => {})
    clearPending()
    setPending(null)
  }

  async function send() {
    setError('')
    setBusy(true)
    const ctl = new AbortController()
    abort.current = ctl
    cancelled.current = false
    try {
      const key = apiKey.trim()
      if (!DEMO && !signedIn) setApiKey(key) // signed in: the passkey session replaces the key

      let token: string
      let ownerKey: string
      let expiresAt: string
      let partSize: number
      let finalized = false
      let plans: FilePlan[] // aligned with `items`

      if (pending && resumeMap) {
        let status
        try {
          status = await api.uploadStatus(pending.token, pending.ownerKey)
        } catch (e) {
          clearPending()
          setPending(null)
          throw new Error(
            e instanceof ApiError && e.status === 410
              ? 'That unfinished upload expired. Your files are still selected: press Create link to start again.'
              : 'Could not resume that upload. Your files are still selected: press Create link to start again.',
          )
        }
        ;({ token, ownerKey } = pending)
        expiresAt = status.expiresAt
        partSize = status.partSize
        finalized = status.finalized
        plans = []
        pending.files.forEach((_, p) => {
          plans[resumeMap[p]] = status.files[p]
        })
      } else {
        const created = await api.createShare(signedIn ? undefined : key, {
          files: items.map((i) => ({ name: i.file.name, size: i.file.size, contentType: i.file.type || 'application/octet-stream' })),
          expiresInDays: days,
          password: usePw && password ? password : undefined,
          downloadLimit: limitCheck.value,
        })
        ;({ token, ownerKey, expiresAt, partSize } = created)
        plans = created.files.map((f) => ({ id: f.id, size: f.size, partCount: f.partCount, complete: false, parts: [] }))
        const p: PendingUpload = {
          token,
          ownerKey,
          createdAt: new Date().toISOString(),
          expiresAt,
          files: items.map((i) => sigOf(i.file)),
          passwordProtected: usePw && !!password,
          downloadLimit: limit ? Number(limit) : null,
        }
        savePending(p) // from here on a crash or closed tab can be resumed
        setPending(p)
      }

      if (!finalized) {
        const limiter = createLimiter(PARTS_IN_FLIGHT)
        const meter = createMeter()
        const sent = items.map((it, i) => (plans[i].complete ? it.file.size : 0))
        let filesDone = plans.filter((p) => p.complete).length
        const totalBytes = items.reduce((a, i) => a + i.file.size, 0)
        // Progress is pushed to the screen a few times a second, not on every network event.
        let queued = false
        const show = () => {
          if (queued) return
          queued = true
          requestAnimationFrame(() => {
            queued = false
            const bytes = sent.reduce((a, b) => a + b, 0)
            meter.sample(bytes)
            setStats({ bytes, speed: meter.speed, eta: meter.eta(totalBytes), filesDone })
            setItems((cur) => cur.map((it, i) => (it.uploaded === sent[i] ? it : { ...it, uploaded: sent[i] })))
          })
        }
        show()
        await mapLimit(plans, FILES_IN_FLIGHT, async (plan, index) => {
          if (plan.complete) {
            patch(index, { uploaded: plan.size, done: true })
            return
          }
          const parts = await uploadParts(items[index].file, partSize, plan.partCount, {
            signal: ctl.signal,
            limiter,
            concurrency: PARTS_IN_FLIGHT,
            alreadyUploaded: plan.parts,
            presign: (n) => api.presign(token, plan.id, ownerKey, n),
            putPart,
            onProgress: (uploaded) => {
              sent[index] = uploaded
              show()
            },
          })
          await api.completeFile(token, plan.id, ownerKey, parts)
          sent[index] = plan.size
          filesDone++
          patch(index, { uploaded: plan.size, done: true })
          show()
        }).catch((e) => {
          ctl.abort(e) // one file failed: stop the others; finished parts stay in storage for Resume upload
          throw e
        })
      }
      await api.finalize(token, ownerKey)
      // Thumbnails for the recipient, made in the background after the link exists. Never holds the link up.
      queuePreviews(plans.map((p, i) => ({ token, ownerKey, fileId: p.id, file: items[i].file })))

      const info = getPending()
      addRecent({
        token,
        ownerKey,
        createdAt: info?.createdAt ?? new Date().toISOString(),
        expiresAt,
        fileCount: items.length,
        totalSize: total,
        passwordProtected: info?.passwordProtected ?? false,
        downloadLimit: info?.downloadLimit ?? null,
      })
      clearPending()

      // The link exists now, so a failed email must never lose it: report it on the next page instead.
      let emailOutcome: { response?: EmailResponse; error?: string } | undefined
      if (emailing) {
        try {
          emailOutcome = {
            response: await api.sendEmail(token, ownerKey, {
              recipients: recipientsOf(draft),
              message: draft.message.trim() || undefined,
              senderName: draft.senderName.trim() || undefined,
              senderEmail: draft.senderEmail.trim() || undefined,
              style: draft.style === 'pictures' ? 'pictures' : undefined,
            }),
          }
        } catch (e) {
          emailOutcome = { error: e instanceof Error ? e.message : 'The email could not be sent.' }
        }
      }
      const delivered = emailOutcome?.response?.results.filter((r) => r.sent).length ?? 0
      if (delivered > 0 && emailOutcome?.response) await celebrate(delivered, emailOutcome.response.results.length)
      nav(`/created/${token}`, { state: { emailOutcome } })
    } catch (err) {
      if (cancelled.current) return // the user cancelled; cancel() already cleaned up
      setStats(null)
      // Keep the pending upload: the files are still selected, so the button turns into "Resume upload".
      const base = err instanceof Error ? err.message : 'Upload failed.'
      setError(getPending() ? `${base} Your progress is saved: press Resume upload to continue.` : base)
      setPending(getPending())
      setItems((cur) => cur.map((i) => (i.done ? i : { ...i, uploaded: 0 })))
      setBusy(false)
    }
  }

  async function cancel() {
    cancelled.current = true
    abort.current?.abort()
    setStats(null)
    setBusy(false)
    setItems((cur) => cur.map((i) => ({ ...i, uploaded: 0, done: false })))
    await discardPending()
  }

  const canSend = items.length > 0 && !busy && (signedIn || apiKey.trim().length > 0) && (resuming || !usePw || password.length > 0) && !emailProblem && !limitCheck.error && !pwError && !fileProblem

  const pct = stats && total ? Math.min(100, Math.floor((stats.bytes / total) * 100)) : 0
  const clearAll = () => setItems([])

  return (
    <main className="page">
      <div className="hero">
        <div className="stack" style={{ gap: 8 }}>
          <div className="prompt">$ nitrodrp send --private</div>
          <h1>
            Send files, <mark>privately</mark>.<span className="cursor" aria-hidden="true" />
          </h1>
          <p className="lede">Upload, set an expiry, share one link. Files are deleted automatically when it runs out.</p>
        </div>
        {!EMBED && <HeroScene />}
      </div>

      <div className="layout">
        <div className="main">
          {pending && !busy && (
            <div className="notice" role="status">
              <p>
                {resuming
                  ? 'Those are the files from your unfinished upload. Press Resume upload to carry on.'
                  : `Unfinished upload: ${pending.files.length} file${pending.files.length === 1 ? '' : 's'} (${formatBytes(pending.files.reduce((a, f) => a + f.size, 0))}). Pick the same files to resume it.`}
              </p>
              <button type="button" className="link-btn" onClick={discardPending}>Discard</button>
            </div>
          )}
          <div
            className={`drop${over ? ' over' : ''}${items.length ? ' compact' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              addFiles(e.dataTransfer.files)
            }}
          >
            {!items.length && <UploadIcon />}
            <div className="title">{items.length ? (TOUCH ? 'Add more files' : 'Drop more files here') : TOUCH ? 'Choose what to send' : 'Drop files here'}</div>
            {!items.length && <div className="muted" style={{ fontSize: 15 }}>{TOUCH ? 'Photos, videos or any other files' : 'or pick them from your computer'}</div>}
            <input ref={input} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
            <div className="drop-actions">
              <button type="button" className="btn outline" disabled={busy} onClick={() => input.current?.click()}>
                {TOUCH ? 'Choose files' : 'Browse files'}
              </button>
              {FOLDERS && (
                <button type="button" className="link-btn icon-link" disabled={busy} onClick={pickFolder}>
                  <FolderIcon /> Add a folder
                </button>
              )}
            </div>
          </div>

          {items.length > 0 && (
            <div className="card files">
              <div className="files-head">
                <span><strong>{items.length} file{items.length === 1 ? '' : 's'}</strong> · {formatBytes(total)}</span>
                {!busy && items.length > 1 && <button type="button" className="link-btn" onClick={clearAll}>Clear all</button>}
              </div>
              {items.map((it, i) => {
                const filePct = it.file.size ? Math.round((it.uploaded / it.file.size) * 100) : 0
                const active = busy && !it.done && it.uploaded > 0
                return (
                  <div className="file-row" key={`${it.file.name}-${i}`}>
                    <KindIcon name={it.file.name} />
                    <div className="body">
                      <div className="top">
                        <span className="name">{it.file.name}</span>
                        {it.done ? (
                          <span className="meta done"><CheckIcon />{formatBytes(it.file.size)}</span>
                        ) : (
                          <span className="meta">{formatBytes(it.file.size)}{active ? ` · ${filePct}%` : ''}</span>
                        )}
                      </div>
                      {fileChecks.perFile[i] && <span className="field-error" role="alert">{fileChecks.perFile[i]}</span>}
                      {active && (
                        <div className="bar thin" aria-hidden="true">
                          <div style={{ width: `${filePct}%` }} />
                        </div>
                      )}
                    </div>
                    <button type="button" className="icon-btn" disabled={busy} aria-label={`Remove ${it.file.name}`} onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))}>
                      <CloseIcon />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          {fileChecks.general && <p className="error" role="alert">{fileChecks.general}</p>}
        </div>

        <form className="card pad side" onSubmit={(e) => { e.preventDefault(); if (canSend) void send() }}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="group-title" id="expiry-label">Link expires after</div>
            <div className="pills" role="group" aria-labelledby="expiry-label">
              {EXPIRY.map((o) => (
                <button key={o.days} type="button" className="pill" disabled={locked} aria-pressed={days === o.days} onClick={() => setDays(o.days)}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="more">
            <button type="button" className="more-toggle" aria-expanded={moreOpen || usePw || !!limit} aria-controls="more-options" onClick={() => setMoreOpen((o) => !o)}>
              <span>More options</span>
              <span className="more-summary">{usePw ? 'Password' : 'No password'} · {limit && !limitCheck.error ? `${limit} download${limit === '1' ? '' : 's'}` : 'Unlimited'}</span>
            </button>
            {(moreOpen || usePw || !!limit) && (
              <div id="more-options" className="stack" style={{ gap: 18, paddingTop: 14 }}>
                <div className="stack" style={{ gap: 10 }}>
                  <label className="check">
                    <input type="checkbox" checked={usePw} disabled={locked} onChange={(e) => setUsePw(e.target.checked)} />
                    <span>Require a password</span>
                  </label>
                  {usePw && (
                    <div className="field">
                      <label htmlFor="pw" className="muted" style={{ fontWeight: 400, fontSize: 14 }}>Password</label>
                      <input id="pw" className="input" type="password" autoComplete="new-password" maxLength={MAX_PASSWORD} aria-invalid={!!pwError} aria-describedby={pwError ? 'pw-err' : undefined} disabled={locked} value={password} onBlur={() => setPwTouched(true)} onChange={(e) => setPassword(e.target.value)} />
                      {pwError && <span id="pw-err" className="field-error" role="alert">{pwError}</span>}
                    </div>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="limit">Download limit</label>
                  <input id="limit" className="input" type="text" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="Unlimited" aria-invalid={!!limitCheck.error} aria-describedby={limitCheck.error ? 'limit-err' : undefined} disabled={locked} value={limit} onChange={(e) => setLimit(e.target.value)} />
                  {limitCheck.error && <span id="limit-err" className="field-error" role="alert">{limitCheck.error}</span>}
                </div>
              </div>
            )}
          </div>

          {config?.emailEnabled && (
            <div className="stack" style={{ gap: 12 }}>
              <label className="check">
                <input type="checkbox" checked={useEmail} disabled={busy} onChange={(e) => setUseEmail(e.target.checked)} />
                <span>Also send the link by email</span>
              </label>
              {useEmail && (
                <>
                  <EmailFields draft={draft} onChange={setDraft} idPrefix="up" maxPerRequest={config.maxRecipientsPerRequest} disabled={busy} />
                  {config.simulated && <p className="hint" style={{ margin: 0 }}>Demo: no email is really sent.</p>}
                </>
              )}
            </div>
          )}

          {!DEMO && !signedIn && (
            <div className="field">
              <label htmlFor="key">Access key</label>
              <input id="key" className="input" type="password" autoComplete="current-password" maxLength={MAX_SECRET} placeholder="Set in the server's .env" value={apiKey} onChange={(e) => setKey(e.target.value)} />
            </div>
          )}

          {resuming && !busy && <p className="hint">Resuming with the settings you chose the first time.</p>}
          {error && <p className="error" role="alert">{error}</p>}

          {busy && stats && (
            <div className="progress-block" aria-live="off">
              <div className="progress-line">
                <strong>{stats.filesDone === items.length ? 'Finishing…' : `Uploading ${items.length > 1 ? `${items.length} files` : '1 file'}`}</strong>
                <span>{pct}%</span>
              </div>
              <div className="bar big" role="progressbar" aria-label="Upload progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${pct}% uploaded`}>
                <div style={{ width: `${pct}%` }} />
              </div>
              <div className="progress-meta">
                {formatBytes(stats.bytes)} of {formatBytes(total)}
                {items.length > 1 && ` · ${stats.filesDone} of ${items.length} files`}
                {stats.speed !== null && stats.speed > 0 && ` · ${formatSpeed(stats.speed)}`}
                {stats.eta !== null && stats.filesDone < items.length && ` · ${formatEta(stats.eta)}`}
              </div>
              <p className="hint" style={{ margin: 0 }}>Keep this page open until the link appears.</p>
            </div>
          )}

          <div className="stack" style={{ paddingTop: 4 }} ref={sendArea}>
            {busy ? (
              <button type="button" className="btn big outline" onClick={cancel}>Cancel upload</button>
            ) : (
              <button type="submit" className="btn big" disabled={!canSend}>{resuming ? 'Resume upload' : 'Create link'}</button>
            )}
            {!busy && (
              <div className="summary">
                {items.length} file{items.length === 1 ? '' : 's'} · {formatBytes(total)} total
              </div>
            )}
          </div>
        </form>
      </div>
      {items.length > 0 && !sendVisible && (
        <div className="send-bar" role="region" aria-label="Send">
          {busy && stats ? (
            <>
              <div className="send-bar-text">
                <strong>Uploading · {pct}%</strong>
                <span>{stats.filesDone} of {items.length} files{stats.speed ? ` · ${formatSpeed(stats.speed)}` : ''}</span>
              </div>
              <div className="bar big" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>
            </>
          ) : (
            <>
              <div className="send-bar-text">
                <strong>{items.length} file{items.length === 1 ? '' : 's'} · {formatBytes(total)}</strong>
                <span>Expires after {EXPIRY.find((o) => o.days === days)?.label}</span>
              </div>
              <button type="button" className="btn" disabled={!canSend} onClick={() => (canSend ? void send() : sendArea.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))}>
                {resuming ? 'Resume upload' : 'Create link'}
              </button>
            </>
          )}
        </div>
      )}
      {celebration && <EmailSent sent={celebration.sent} total={celebration.total} onDone={celebration.done} />}
    </main>
  )
}
