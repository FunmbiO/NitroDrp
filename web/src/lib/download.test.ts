import { describe, expect, it } from 'vitest'
import { downloadMethod, isIos } from './download'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15'

describe('iOS detection', () => {
  it('knows iPhones and iPads, including an iPad posing as a Mac', () => {
    expect(isIos(IPHONE)).toBe(true)
    expect(isIos('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)')).toBe(true)
    expect(isIos(MAC, 'MacIntel', 5)).toBe(true)
  })
  it('does not mistake a Mac, Android or Windows', () => {
    expect(isIos(MAC, 'MacIntel', 0)).toBe(false)
    expect(isIos('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile')).toBe(false)
    expect(isIos('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false)
  })
})

describe('how a download starts', () => {
  it('navigates on an iPhone for one real address', () => {
    expect(downloadMethod('https://drop.example.com/api/shares/abc/zip?exp=1&sig=2', 1, true)).toBe('navigate')
  })
  it('uses a link everywhere else', () => {
    expect(downloadMethod('https://drop.example.com/x', 1, false)).toBe('link')
  })
  it('uses a link for several at once (navigating would cancel the earlier ones)', () => {
    expect(downloadMethod('https://drop.example.com/x', 3, true)).toBe('link')
  })
  it("keeps a link for the demo's in-memory files, which need their names", () => {
    expect(downloadMethod('blob:https://demo.example.com/1234', 1, true)).toBe('link')
  })
})
