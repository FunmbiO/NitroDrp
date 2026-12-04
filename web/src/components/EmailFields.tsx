import { useEffect, useRef } from 'react'
import { MAX_MESSAGE, isPlainAddress, parseRecipients, pasteInto, withRow, withoutRow } from '../lib/email'
import { MAX_RECIPIENT_TEXT } from '../lib/validate'

export type EmailStyle = 'standard' | 'pictures'

export interface EmailDraft {
  /** One entry per address box. */
  recipients: string[]
  senderName: string
  senderEmail: string
  message: string
  /** "pictures" sends the client version: "Here are your pictures. Thank you for booking ...". */
  style: EmailStyle
}
export const emptyDraft = (): EmailDraft => ({ recipients: [''], senderName: '', senderEmail: '', message: '', style: 'standard' })

/** The addresses the boxes hold, tidied: no blanks, no repeats, and any that were typed together split apart. */
export const recipientsOf = (d: EmailDraft) => parseRecipients(d.recipients.join(' ')).valid

/** Why this draft can't be sent yet, or '' when it can. Shown under the boxes as you type. */
export function draftProblem(d: EmailDraft, maxPerRequest: number): string {
  const { valid, invalid } = parseRecipients(d.recipients.join(' '))
  if (invalid.length) return `"${invalid[0]}" isn't a valid email address.`
  if (valid.length > maxPerRequest) return `Send to at most ${maxPerRequest} people at a time (you have ${valid.length}).`
  if (d.senderEmail.trim() && parseRecipients(d.senderEmail).valid.length !== 1) return 'Your email address isn\'t valid.'
  return ''
}

interface Props {
  draft: EmailDraft
  onChange: (d: EmailDraft) => void
  idPrefix: string
  maxPerRequest: number
  /** The name recipients know you by, for the wording of the pictures email. */
  brandName?: string
  disabled?: boolean
}

/** The shared inputs for "also send this by email". The sender's address only receives replies; mail is sent from the server's own address. */
export function EmailFields({ draft, onChange, idPrefix, maxPerRequest, brandName, disabled }: Props) {
  const set = (patch: Partial<EmailDraft>) => onChange({ ...draft, ...patch })
  const rows = draft.recipients
  const valid = recipientsOf(draft)
  const problem = draftProblem(draft, maxPerRequest)
  const focusRow = useRef<number | null>(null)
  const refs = useRef<(HTMLInputElement | null)[]>([])

  // After a box is added, the cursor goes into it.
  useEffect(() => {
    if (focusRow.current !== null) {
      refs.current[focusRow.current]?.focus()
      focusRow.current = null
    }
  }, [rows.length])

  const setRow = (i: number, value: string) => set({ recipients: rows.map((v, j) => (j === i ? value : v)) })
  const add = () => {
    if (rows.length >= maxPerRequest) return
    focusRow.current = rows.length
    set({ recipients: withRow(rows, maxPerRequest) })
  }
  const bad = (v: string) => v.trim() !== '' && !isPlainAddress(v.trim())
  const thanks = brandName ? `Thank you for booking ${brandName}.` : 'Thank you for booking.'

  return (
    <div className="stack email-fields" style={{ gap: 14 }}>
      <div className="field">
        <label htmlFor={`${idPrefix}-to-0`}>Send to</label>
        <div className="stack" style={{ gap: 8 }}>
          {rows.map((value, i) => (
            <div className="addr-row" key={i}>
              <input
                id={`${idPrefix}-to-${i}`}
                ref={(el) => void (refs.current[i] = el)}
                className="input"
                type="text"
                inputMode="email"
                autoCapitalize="none"
                placeholder={i === 0 ? 'name@example.com' : 'another@example.com'}
                aria-label={i === 0 ? undefined : `Email address ${i + 1}`}
                autoComplete="off"
                spellCheck={false}
                maxLength={MAX_RECIPIENT_TEXT}
                aria-invalid={bad(value)}
                aria-describedby={`${idPrefix}-hint`}
                disabled={disabled}
                value={value}
                onChange={(e) => setRow(i, e.target.value)}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text')
                  if (/[\s,;]/.test(text.trim())) {
                    e.preventDefault()
                    set({ recipients: pasteInto(rows, i, text, maxPerRequest) })
                  }
                }}
                onKeyDown={(e) => {
                  // Enter adds the next box (and never sends the surrounding form)
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (value.trim() && i === rows.length - 1) add()
                    else refs.current[i + 1]?.focus()
                  }
                }}
              />
              {rows.length > 1 && (
                <button type="button" className="icon-btn" aria-label={`Remove email address ${i + 1}`} disabled={disabled} onClick={() => set({ recipients: withoutRow(rows, i) })}>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="addr-actions">
          <button type="button" className="link-btn" disabled={disabled || rows.length >= maxPerRequest} onClick={add}>+ Add another email</button>
        </div>
        <p id={`${idPrefix}-hint`} className={problem ? 'error' : 'hint'} role={problem ? 'alert' : undefined} style={{ margin: 0 }}>
          {problem || (valid.length ? `${valid.length} recipient${valid.length === 1 ? '' : 's'}.` : `Up to ${maxPerRequest} at a time.`)}
        </p>
      </div>
      <div className="two">
        <div className="field">
          <label htmlFor={`${idPrefix}-name`}>Your name</label>
          <input id={`${idPrefix}-name`} className="input" maxLength={60} autoComplete="name" disabled={disabled} value={draft.senderName} onChange={(e) => set({ senderName: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-from`}>Your email (for replies)</label>
          <input id={`${idPrefix}-from`} className="input" type="email" autoComplete="email" maxLength={254} disabled={disabled} value={draft.senderEmail} onChange={(e) => set({ senderEmail: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-msg`}>Message <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
        <textarea id={`${idPrefix}-msg`} className="input" rows={3} maxLength={MAX_MESSAGE} disabled={disabled} value={draft.message} onChange={(e) => set({ message: e.target.value })} />
        <span className="hint" aria-live="off" style={{ textAlign: 'right' }}>{draft.message.length} / {MAX_MESSAGE}</span>
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <label className="check">
          <input type="checkbox" checked={draft.style === 'pictures'} disabled={disabled} onChange={(e) => set({ style: e.target.checked ? 'pictures' : 'standard' })} />
          <span>Client pictures email</span>
        </label>
        <p className="hint" style={{ margin: 0 }}>
          {draft.style === 'pictures' ? `Says "Here are your pictures. ${thanks}" and leaves out the file names.` : `Instead of the usual wording, says "Here are your pictures. ${thanks}"`}
        </p>
      </div>
      <p className="hint" style={{ margin: 0 }}>The email contains the link, never the password. If you set a password, tell them separately.</p>
    </div>
  )
}
