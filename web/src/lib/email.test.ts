import { describe, expect, it } from 'vitest'
import { isPlainAddress, parseRecipients, pasteInto, withRow, withoutRow } from './email'

describe('isPlainAddress', () => {
  it.each(['a@example.com', 'first.last+tag@mail.example.co.uk', 'x_y-z@sub.example.org'])('accepts %s', (a) => expect(isPlainAddress(a)).toBe(true))
  it.each(['', 'a', 'a@b', 'a@example.', '@example.com', 'a b@example.com', 'Bob <b@example.com>', 'a@b@example.com', 'a@example.com\nBcc: x@y.z', 'a@-example.com'])(
    'rejects %j',
    (a) => expect(isPlainAddress(a)).toBe(false),
  )
  it('rejects absurdly long addresses', () => expect(isPlainAddress(`${'a'.repeat(250)}@example.com`)).toBe(false))
})

describe('parseRecipients', () => {
  it('splits on commas, semicolons, spaces and new lines', () => {
    expect(parseRecipients('a@example.com, b@example.com;c@example.com\nd@example.com  e@example.com').valid).toHaveLength(5)
  })
  it('drops repeats regardless of case', () => {
    expect(parseRecipients('A@Example.com a@example.com').valid).toEqual(['A@Example.com'])
  })
  it('separates the ones that are not addresses so they can be shown', () => {
    expect(parseRecipients('a@example.com nope b@c')).toEqual({ valid: ['a@example.com'], invalid: ['nope', 'b@c'] })
  })
  it('is empty for blank input', () => expect(parseRecipients('  \n ,; ')).toEqual({ valid: [], invalid: [] }))
})

describe('address boxes', () => {
  it('adds a box up to the limit, and never removes the last one', () => {
    expect(withRow(['a@example.com'], 3)).toEqual(['a@example.com', ''])
    expect(withRow(['a', 'b', 'c'], 3)).toEqual(['a', 'b', 'c'])
    expect(withoutRow(['a', 'b'], 0)).toEqual(['b'])
    expect(withoutRow(['a'], 0)).toEqual([''])
  })

  it('puts one pasted address in the box, and several across boxes', () => {
    expect(pasteInto([''], 0, 'a@example.com', 10)).toEqual(['a@example.com'])
    expect(pasteInto([''], 0, 'a@example.com, b@example.com\nc@example.com', 10)).toEqual(['a@example.com', 'b@example.com', 'c@example.com'])
  })

  it('reuses empty boxes first and keeps later ones in order', () => {
    expect(pasteInto(['', '', 'z@example.com'], 0, 'a@example.com b@example.com', 10)).toEqual(['a@example.com', 'b@example.com', 'z@example.com'])
    expect(pasteInto(['x@example.com', 'y@example.com'], 0, 'a@example.com b@example.com', 10)).toEqual(['a@example.com', 'b@example.com', 'y@example.com'])
  })

  it('stops at the limit', () => {
    expect(pasteInto([''], 0, 'a@example.com b@example.com c@example.com d@example.com', 3)).toEqual(['a@example.com', 'b@example.com', 'c@example.com'])
  })

  it('an empty paste leaves a box blank rather than breaking', () => {
    expect(pasteInto(['x'], 0, '  ', 3)).toEqual([''])
  })
})
