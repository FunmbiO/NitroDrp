import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { transfers, type Transfer } from '../lib/transfers'
import { formatBytes } from '../lib/format'
import { formatEta, formatSpeed } from '../lib/meter'
import { CloseIcon } from './Icons'

const STATE_WORDS: Record<Transfer['state'], string> = {
  preparing: 'Preparing',
  transferring: 'Downloading',
  retrying: 'Connection dropped, retrying',
  ready: 'Ready',
  'handed-off': 'Downloading in your browser',
  completed: 'Done',
  cancelled: 'Cancelled',
  failed: 'Failed',
}

const active = (t: Transfer) => t.state === 'preparing' || t.state === 'transferring' || t.state === 'retrying'

function percent(t: Transfer) {
  return t.total ? Math.min(100, Math.floor((t.bytes / t.total) * 100)) : null
}

function Row({ t }: { t: Transfer }) {
  const pct = percent(t)
  const measured = t.state === 'transferring' && pct !== null
  return (
    <li className={`xfer xfer-${t.state}`}>
      <div className="xfer-top">
        <span className="xfer-title" title={t.title}>{t.title}</span>
        {(t.state === 'completed' || t.state === 'cancelled' || t.state === 'handed-off' || t.state === 'failed') && (
          <button type="button" className="xfer-x" aria-label={`Dismiss ${t.title}`} onClick={() => transfers.remove(t.id)}><CloseIcon /></button>
        )}
      </div>
      <div className="xfer-status">
        <span className="xfer-state">{t.kind === 'save' && t.state === 'transferring' ? 'Getting them ready' : STATE_WORDS[t.state]}{measured ? ` · ${pct}%` : ''}</span>
        {t.files && t.files.total > 1 && <span> · {t.files.done} of {t.files.total} files</span>}
      </div>
      {(active(t) || t.state === 'ready') && (
        <div
          className={`bar${measured || t.state === 'ready' ? '' : ' indeterminate'}`}
          role="progressbar"
          aria-label={t.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={measured ? pct! : t.state === 'ready' ? 100 : undefined}
        >
          <div style={{ width: `${t.state === 'ready' ? 100 : pct ?? 0}%` }} />
        </div>
      )}
      {active(t) && t.bytes > 0 && (
        <div className="xfer-meta">
          {formatBytes(t.bytes)}{t.total ? ` of ${formatBytes(t.total)}` : ''}
          {t.speed ? ` · ${formatSpeed(t.speed)}` : ''}
          {t.eta !== null && t.total ? ` · ${formatEta(t.eta)}` : ''}
        </div>
      )}
      {t.current && active(t) && <div className="xfer-meta xfer-current">{t.current}</div>}
      {t.message && <div className="xfer-msg">{t.message}</div>}
      {(t.action || t.retry || (t.cancel && active(t))) && (
        <div className="xfer-actions">
          {t.action && <button type="button" className="btn" onClick={t.action.run}>{t.action.label}</button>}
          {t.retry && <button type="button" className="btn outline" onClick={t.retry}>Try again</button>}
          {t.cancel && active(t) && <button type="button" className="link-btn" onClick={t.cancel}>Cancel</button>}
        </div>
      )}
    </li>
  )
}

/**
 * The downloads and saves in progress, wherever you are in the app: a small panel at the bottom right on a computer,
 * a sheet along the bottom on a phone. It folds away to a single line, and disappears when there's nothing to show.
 */
export function TransferPanel() {
  const list = useSyncExternalStore(transfers.subscribe, transfers.snapshot)
  const [open, setOpen] = useState(false)
  const [said, setSaid] = useState('')
  const lastStates = useRef(new Map<string, string>())

  // Screen readers hear when something starts, finishes or needs a tap; never every byte.
  useEffect(() => {
    for (const t of list) {
      const before = lastStates.current.get(t.id)
      if (before !== t.state && t.state !== 'transferring' && t.state !== 'retrying') setSaid(`${t.title}: ${STATE_WORDS[t.state]}. ${t.message ?? ''}`)
      lastStates.current.set(t.id, t.state)
    }
    // It opens itself only when something needs you (a tap to save, a failure); a running download stays a one-line pill.
    if (list.some((t) => (t.state === 'ready' || t.state === 'failed') && lastStates.current.get(t.id) === t.state)) setOpen(true)
  }, [list])

  // Leave room at the bottom of the page, so the panel never sits on top of the last buttons.
  useEffect(() => {
    document.documentElement.classList.toggle('has-xfer', list.length > 0)
    return () => document.documentElement.classList.remove('has-xfer')
  }, [list.length])

  if (!list.length) return <div className="visually-hidden" aria-live="polite">{said}</div>
  const running = list.filter(active)
  const bytes = running.reduce((a, t) => a + t.bytes, 0)
  const total = running.every((t) => t.total) ? running.reduce((a, t) => a + (t.total ?? 0), 0) : null
  const summary = running.length
    ? `${running.length === 1 ? running[0].title : `${running.length} downloads`}${total ? ` · ${Math.floor((bytes / total) * 100)}%` : ''}`
    : list.some((t) => t.state === 'ready')
      ? 'Ready to save'
      : list.some((t) => t.state === 'failed')
        ? 'Something needs attention'
        : 'Downloads'

  return (
    <aside className={`xfer-panel${open ? ' open' : ''}`} aria-label="Downloads">
      <div className="visually-hidden" aria-live="polite">{said}</div>
      <button type="button" className="xfer-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`xfer-dot${running.length ? ' live' : ''}`} aria-hidden="true" />
        <span className="xfer-summary">{summary}</span>
        <span className="xfer-chev" aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && <ul className="xfer-list">{list.map((t) => <Row key={t.id} t={t} />)}</ul>}
    </aside>
  )
}
