/** An iPhone or iPad (including an iPad that says it is a Mac). */
export function isIos(ua: string, platform = '', touchPoints = 0): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && touchPoints > 1)
}

/**
 * How to start this download. iPhones are unreliable with a hidden link clicked after a network call (the usual way):
 * they can drop it silently, so a real address goes there by navigating to it, which Safari treats as a download
 * (the page stays open because the answer is an attachment). Everything else, and the demo's in-memory files, which
 * need their file name, use the link.
 */
export function downloadMethod(url: string, count: number, ios: boolean): 'navigate' | 'link' {
  return ios && count === 1 && !url.startsWith('blob:') ? 'navigate' : 'link'
}

/** Starts a browser download without leaving the page. `count` is how many are being started together. */
export function startDownload(url: string, fileName: string | undefined, count = 1) {
  const ios = typeof navigator !== 'undefined' && isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  if (downloadMethod(url, count, ios) === 'navigate') {
    location.assign(url)
    return
  }
  const a = document.createElement('a')
  a.href = url
  if (fileName) a.download = fileName // only honoured for same-origin/blob URLs, which is all demo mode uses
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** The app installed on the Home Screen, where iPhones are most likely to refuse to save a download. */
export function isInstalledOnIos(): boolean {
  if (typeof navigator === 'undefined') return false
  return isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints) &&
    ((navigator as unknown as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches)
}
