import { useEffect, useRef } from 'react'
import type { ShareFileView } from '../lib/api'
import { formatBytes } from '../lib/format'
import { extOf } from '../lib/media'
import { ChevronIcon, CloseIcon, DownloadIcon, PhotoIcon, ShareIcon, VideoIcon } from './Icons'

interface Props {
  files: ShareFileView[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  onDownload: (f: ShareFileView) => void
  /** Present when this phone can save to its photo library and the file belongs there. */
  onSavePhoto?: (f: ShareFileView) => void
  canSavePhoto: (f: ShareFileView) => boolean
  disabled?: boolean
}

/**
 * Full-screen look at one photo or video: swipe or use the arrow keys to move, Escape to close. Shows the
 * screen-sized preview, never the original (that's what Download is for); videos play from storage with seeking.
 */
export function Viewer({ files, index, onIndex, onClose, onDownload, onSavePhoto, canSavePhoto, disabled }: Props) {
  const f = files[index]
  const closeRef = useRef<HTMLButtonElement>(null)
  const startX = useRef<number | null>(null)
  const prev = () => index > 0 && onIndex(index - 1)
  const next = () => index < files.length - 1 && onIndex(index + 1)

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') prev()
      else if (e.key === 'ArrowRight') next()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  // the neighbours' previews load ahead, so moving along is instant
  useEffect(() => {
    for (const n of [files[index - 1], files[index + 1]]) if (n?.view) new Image().src = n.view
  }, [files, index])

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`${f.name}, ${index + 1} of ${files.length}`}
      onPointerDown={(e) => (startX.current = e.clientX)}
      onPointerUp={(e) => {
        if (startX.current === null) return
        const dx = e.clientX - startX.current
        startX.current = null
        if (Math.abs(dx) > 60) (dx > 0 ? prev : next)()
      }}>
      <div className="viewer-bar">
        <span className="viewer-count">{index + 1} / {files.length}</span>
        <button ref={closeRef} type="button" className="viewer-btn" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </div>
      <div className="viewer-stage">
        {f.kind === 'video' && f.stream ? (
          <video key={f.id} className="viewer-media" src={f.stream} poster={f.view ?? undefined} controls playsInline preload="metadata" />
        ) : f.view ? (
          <img key={f.id} className="viewer-media" src={f.view} alt={f.name} decoding="async" draggable={false} />
        ) : (
          <div className="viewer-none">
            {f.kind === 'video' ? <VideoIcon size={56} /> : <PhotoIcon size={56} />}
            <p>{f.kind === 'raw' ? `A camera RAW file (.${extOf(f.name).toUpperCase()}). Download it to open in your editor.` : 'No preview for this one. Download it to see it.'}</p>
          </div>
        )}
        {index > 0 && <button type="button" className="viewer-nav prev" aria-label="Previous" onClick={prev}><ChevronIcon dir="left" /></button>}
        {index < files.length - 1 && <button type="button" className="viewer-nav next" aria-label="Next" onClick={next}><ChevronIcon /></button>}
      </div>
      <div className="viewer-foot">
        <div className="viewer-name"><strong>{f.name}</strong><span>{formatBytes(f.size)}{f.kind === 'video' && f.view && !f.stream ? ' · download to play' : ''}</span></div>
        <div className="viewer-actions">
          {onSavePhoto && canSavePhoto(f) && (
            <button type="button" className="btn" disabled={disabled} onClick={() => onSavePhoto(f)}><ShareIcon /> Save to Photos</button>
          )}
          <button type="button" className={onSavePhoto && canSavePhoto(f) ? 'btn outline' : 'btn'} disabled={disabled} onClick={() => onDownload(f)}><DownloadIcon /> Download</button>
        </div>
      </div>
    </div>
  )
}
