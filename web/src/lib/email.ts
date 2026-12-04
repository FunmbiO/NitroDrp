/** Same rule as the server: plain `name@domain.tld`, nothing else (no "Name <addr>", no lists, no control characters). */
const PLAIN = /^[^\s@<>(),;:"[\]\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/

export const isPlainAddress = (s: string) => s.length <= 254 && PLAIN.test(s)

export interface ParsedRecipients {
  valid: string[]
  invalid: string[]
}

/** Splits what someone typed or pasted (commas, semicolons, spaces, new lines), drops repeats in any letter case. */
export function parseRecipients(text: string): ParsedRecipients {
  const seen = new Set<string>()
  const valid: string[] = []
  const invalid: string[] = []
  for (const raw of text.split(/[\s,;]+/)) {
    const s = raw.trim()
    if (!s) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    ;(isPlainAddress(s) ? valid : invalid).push(s)
  }
  return { valid, invalid }
}

export const MAX_MESSAGE = 1000

/** The address boxes: always at least one, and never more than `max`. */
export function withRow(list: string[], max: number): string[] {
  return list.length >= max ? list : [...list, '']
}

export function withoutRow(list: string[], index: number): string[] {
  const next = list.filter((_, i) => i !== index)
  return next.length ? next : ['']
}

/**
 * Puts pasted text into the boxes. One address just goes in the box. Several (commas, spaces, new lines) fill this box
 * and the ones after it, adding boxes as needed, up to `max`; blank boxes are reused first.
 */
export function pasteInto(list: string[], index: number, text: string, max: number): string[] {
  const parts = text.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean)
  if (parts.length <= 1) return list.map((v, i) => (i === index ? (parts[0] ?? '') : v))
  const next = [...list]
  next[index] = parts[0]
  let at = index + 1
  for (const p of parts.slice(1)) {
    if (at < next.length && next[at].trim() === '') next[at] = p
    else if (next.length < max) next.splice(at, 0, p)
    else break
    at++
  }
  return next
}
