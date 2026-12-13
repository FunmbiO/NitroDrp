// Downloads, end to end, against the real API (S3 and DynamoDB emulated by moto) in a real browser.
// Checks every saved file byte for byte against the original. Start the stack like passkeys.mjs, with passkeys OFF
// (the access key makes the link), and storage reachable from the page with CORS (dev/s3-edge or real S3).
//   node e2e/transfers-real.mjs
//
// The save dialogs and the phone's share sheet can't be driven by a test, so they are replaced with stand-ins that
// write to the browser's private storage (OPFS) and record what would have been shared. Everything else is real:
// the API calls, the signed storage URLs, the bytes, the progress the page shows.
import { chromium, devices } from 'playwright'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const BASE = (process.env.BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '')
const KEY = process.env.API_KEY ?? 'dev-access-key-change-me'
const results = []
const ok = (pass, message) => {
  results.push(pass)
  console.log(`${pass ? 'PASS' : 'FAIL'} ${message}`)
}
const sha = (buf) => createHash('sha256').update(buf).digest('hex')

// ---- test files: real JPEGs (so previews are made), a real video, a document, and one big file for progress
const dir = mkdtempSync(join(tmpdir(), 'nd-transfers-'))
const files = {}
const add = (name, buf) => {
  writeFileSync(join(dir, name), buf)
  files[name] = sha(buf)
}
for (let i = 0; i < 4; i++) {
  const p = join(dir, `IMG_${200 + i}.jpg`)
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=1600x1200:rate=1`, '-frames:v', '1', '-q:v', String(3 + i), p])
  files[`IMG_${200 + i}.jpg`] = sha(readFileSync(p))
}
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(dir, 'clip.mp4')])
files['clip.mp4'] = sha(readFileSync(join(dir, 'clip.mp4')))
add('Contract.pdf', randBytes(40_000))
add('footage.bin', randBytes(60 * 1024 * 1024))
function randBytes(n) {
  return randomBytes(n)
}

// Stand-ins for the save dialogs: write into OPFS, under the names the page asked for.
const opfsPickers = () => {
  window.showSaveFilePicker = async ({ suggestedName }) => {
    window.__picked = true
    const root = await navigator.storage.getDirectory()
    return root.getFileHandle(suggestedName, { create: true })
  }
  window.showDirectoryPicker = async () => {
    const root = await navigator.storage.getDirectory()
    return root.getDirectoryHandle('picked-folder', { create: true })
  }
}
const readOpfs = (page, path) =>
  page.evaluate(async (path) => {
    let d = await navigator.storage.getDirectory()
    const parts = path.split('/')
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p)
    const f = await (await d.getFileHandle(parts.at(-1))).getFile()
    const hash = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
    return { size: f.size, sha: [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('') }
  }, path)

const browser = await chromium.launch()
const errors = []
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => m.type() === 'error' && !/fonts\.g|Failed to load resource|net::ERR_FAILED/.test(m.text()) && errors.push(m.text().slice(0, 200)))
}

try {
  // ---- sender
  const s = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const sp = await s.newPage()
  watch(sp)
  await sp.goto(`${BASE}/?splash=0`)
  await sp.setInputFiles('input[type=file]', Object.keys(files).map((n) => join(dir, n)))
  ok((await sp.textContent('.files-head')).includes('7 files'), 'the sender sees the file count and total before sending')
  await sp.fill('#key', KEY)
  await sp.click('button[type=submit]')
  await sp.waitForSelector('.progress-block', { timeout: 10_000 })
  ok(true, 'upload progress appears straight away')
  await sp.waitForURL('**/created/**', { timeout: 120_000 })
  const token = sp.url().split('/').pop()
  await sp.waitForFunction(() => !document.body.textContent.includes('Making thumbnails'), null, { timeout: 60_000 })
  ok(true, 'the link is ready, and thumbnails finish in the background afterwards')

  // ---- recipient on a computer (Chromium: saves straight to disk)
  const r = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  await r.addInitScript(opfsPickers)
  const rp = await r.newPage()
  watch(rp)
  await rp.goto(`${BASE}/d/${token}?splash=0`)
  await rp.waitForSelector('.gallery img')
  await rp.waitForFunction(() => document.querySelectorAll('.gallery img').length === 5, null, { timeout: 30_000 }).catch(() => {})
  ok((await rp.locator('.gallery img').count()) === 5, 'the gallery shows thumbnails for the 4 photos and the video')
  ok((await rp.locator('.dl-row').count()) === 2, 'the other files are listed under them')

  // a big file, with the network slowed so progress is visible
  const cdp = await r.newCDPSession(rp)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 15 * 1024 * 1024, uploadThroughput: -1 })
  await rp.click('button[aria-label="Download footage.bin"]')
  await rp.waitForFunction(() => /footage\.bin · \d+%/.test(document.querySelector('.xfer-head')?.textContent ?? ''), null, { timeout: 10_000 })
  ok(true, 'a running download shows as a small pill with its percentage, out of the way of the page')
  await rp.click('.xfer-head') // open the panel for the details
  await rp.waitForSelector('.xfer-transferring', { timeout: 10_000 })
  const mid = await rp.textContent('.xfer-transferring')
  ok(/\d+%/.test(mid) && /of 62.9 MB/.test(mid), `the panel shows real progress while it downloads ("${mid.replace(/\s+/g, ' ').slice(0, 90)}")`)
  await rp.waitForFunction(() => document.querySelector('.xfer-transferring .xfer-meta')?.textContent.includes('/s'), null, { timeout: 10_000 })
  ok(/MB\/s|KB\/s/.test(await rp.textContent('.xfer-transferring .xfer-meta')), 'and a measured speed')
  await rp.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/download-progress.png` : join(dir, 'p.png') })
  const saved = await rp.waitForEvent('download', { timeout: 60_000 })
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  const bigPath = join(dir, 'got-footage.bin')
  await saved.saveAs(bigPath)
  ok(saved.suggestedFilename() === 'footage.bin' && sha(readFileSync(bigPath)) === files['footage.bin'], 'one click: downloaded in the page with progress, then saved under its name, byte for byte')
  ok(!(await rp.evaluate(() => window.__picked)), 'no Save dialog for a file this size')

  // a file bigger than the in-page limit goes straight to disk instead (Chrome/Edge), still with progress
  await rp.evaluate(() => (window.__nitrodrpMemoryLimit = 10 * 1024 * 1024))
  await rp.click('button[aria-label="Download footage.bin"]')
  await rp.waitForFunction(() => [...document.querySelectorAll('.xfer-completed')].some((x) => x.textContent.includes('Saved where you chose')), null, { timeout: 60_000 })
  const big = await readOpfs(rp, 'footage.bin')
  ok(big.sha === files['footage.bin'], `a big file goes to disk through the Save dialog, byte for byte (${big.size} bytes)`)
  await rp.evaluate(() => delete window.__nitrodrpMemoryLimit)

  // everything into a folder
  await rp.click('button:has-text("Save to a folder instead")')
  await rp.waitForFunction(() => [...document.querySelectorAll('.xfer')].some((x) => x.textContent.includes('Everything is in the folder')), null, { timeout: 60_000 })
  let same = 0
  for (const [name, hash] of Object.entries(files)) if ((await readOpfs(rp, `picked-folder/${name}`)).sha === hash) same++
  ok(same === 7, `"Save to a folder" put all 7 files there, each byte for byte (${same}/7)`)

  // the zip, to disk, with progress
  const [zipDl] = await Promise.all([rp.waitForEvent('download', { timeout: 60_000 }), rp.click('button:has-text("Download all as .zip")')])
  const zipPath = join(dir, 'got.zip')
  await zipDl.saveAs(zipPath)
  const listing = execFileSync('unzip', ['-l', zipPath]).toString()
  ok(zipDl.suggestedFilename().endsWith('files.zip') && Object.keys(files).every((n) => listing.includes(n)), `the zip of everything downloads with progress and holds all 7 files (${(readFileSync(zipPath).length / 1e6).toFixed(1)} MB)`)
  execFileSync('unzip', ['-o', '-q', zipPath, '-d', join(dir, 'unzipped')])
  ok(Object.entries(files).every(([n, h]) => sha(readFileSync(join(dir, 'unzipped', n))) === h), 'every file inside the zip is byte for byte the original')

  // viewer: open a photo, move with the keyboard, download from it
  await rp.click('.tile >> nth=0')
  await rp.waitForSelector('.viewer img')
  await rp.keyboard.press('ArrowRight')
  ok((await rp.textContent('.viewer-count')).trim() === '2 / 5', 'the viewer moves with the arrow keys')
  await rp.keyboard.press('Escape')
  ok((await rp.locator('.viewer').count()) === 0, 'Escape closes it')

  // when storage won't let the page read a file, the browser takes over, and the page says so
  // (storage without CORS for this site: the page's own reads fail the way a CORS refusal looks to a page, while the
  // browser's download of the same address still works)
  await r.route(/127\.0\.0\.1:5001|amazonaws|cloudfront/, (route) =>
    route.request().headers().origin ? route.abort('failed') : route.continue())
  await rp.click('button[aria-label="Download Contract.pdf"]')
  await rp.waitForSelector('.xfer-handed-off', { timeout: 10_000 })
  ok((await rp.textContent('.xfer-handed-off')).includes("can't see that download"), 'a download the page cannot read is handed to the browser, honestly labelled')
  await r.unroute(/127\.0\.0\.1:5001|amazonaws|cloudfront/)

  // ---- recipient on a phone: in-page download with progress, then Save to Photos through the share sheet
  const phone = await browser.newContext({ ...devices['iPhone 14'], defaultBrowserType: undefined })
  await phone.addInitScript(() => {
    window.__shared = []
    navigator.canShare = (d) => !!d?.files?.length
    navigator.share = async (d) => {
      for (const f of d.files) {
        const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
        window.__shared.push({ name: f.name, type: f.type, size: f.size, sha: [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('') })
      }
    }
  })
  const mp = await phone.newPage()
  watch(mp)
  await mp.goto(`${BASE}/d/${token}?splash=0`)
  await mp.waitForSelector('.gallery img')
  ok(await mp.locator('button:has-text("Save all to Photos")').isVisible(), 'a phone that can share files is offered "Save all to Photos"')
  await mp.click('.tile >> nth=1')
  await mp.waitForSelector('.viewer button:has-text("Save to Photos")')
  await mp.click('.viewer button:has-text("Save to Photos")')
  await mp.keyboard.press('Escape')
  await mp.waitForSelector('.xfer-ready', { timeout: 20_000 })
  ok((await mp.textContent('.xfer-ready')).includes('Save Image'), 'once downloaded it waits for the one tap the phone needs, and says what to pick')
  await mp.click('.xfer-ready button:has-text("Save to Photos")')
  await mp.waitForSelector('.xfer-completed')
  const shared = await mp.evaluate(() => window.__shared)
  ok(shared.length === 1 && shared[0].name === 'IMG_201.jpg' && shared[0].type === 'image/jpeg' && shared[0].sha === files['IMG_201.jpg'],
    'the share sheet gets the original photo, untouched, as a JPEG with its own name')
  ok(!(await mp.textContent('.xfer-completed')).match(/saved to photos/i), 'and the page never claims it was saved to Photos (only the phone knows)')

  // several at once
  await mp.click('button:has-text("Select")')
  await mp.click('.tile >> nth=0')
  await mp.click('.tile >> nth=2')
  await mp.click('.tile >> nth=4') // the video
  await mp.click('.sticky-bar button:has-text("Save to Photos")')
  await mp.waitForSelector('.xfer-ready', { timeout: 20_000 })
  await mp.click('.xfer-ready button:has-text("Save to Photos")')
  await mp.waitForFunction(() => window.__shared.length === 4)
  const batch = (await mp.evaluate(() => window.__shared)).slice(1)
  ok(batch.length === 3 && batch.every((f) => files[f.name] === f.sha) && batch.some((f) => f.type === 'video/mp4'), 'three chosen (two photos and the video) go to the sheet together, each the original')

  // a document on an iPhone: Safari's own download takes it (reliable for big files), and the page says where to look
  await mp.click('button[aria-label="Download Contract.pdf"]')
  await mp.waitForSelector('.xfer-handed-off', { timeout: 20_000 })
  ok((await mp.textContent('.xfer-handed-off')).includes("Safari's address bar"), 'on an iPhone a document goes to Safari\'s downloads, and the page says where to find it')

  // the same on Android: downloaded in the page with progress, then one tap saves it
  const android = await browser.newContext({ ...devices['Pixel 7'] })
  const ap = await android.newPage()
  watch(ap)
  await ap.goto(`${BASE}/d/${token}?splash=0`)
  await ap.waitForSelector('button[aria-label="Download Contract.pdf"]')
  await ap.click('button[aria-label="Download Contract.pdf"]')
  await ap.waitForSelector('.xfer-ready button:has-text("Save")', { timeout: 20_000 })
  const [doc] = await Promise.all([ap.waitForEvent('download'), ap.click('.xfer-ready button:has-text("Save")')])
  const docPath = join(dir, 'got-contract.pdf')
  await doc.saveAs(docPath)
  ok(sha(readFileSync(docPath)) === files['Contract.pdf'], 'on Android a document downloads in the page, then one tap saves it, byte for byte')

  ok(errors.length === 0, `no errors in any page${errors.length ? ': ' + errors.join(' | ') : ''}`)
} catch (err) {
  ok(false, `unexpected error: ${err.message}`)
} finally {
  await browser.close()
}
const failed = results.filter((r) => !r).length
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.')
process.exit(failed ? 1 : 0)
