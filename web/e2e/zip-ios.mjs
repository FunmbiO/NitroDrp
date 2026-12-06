// Downloads a zip the way an iPhone does, against the real API (S3 and DynamoDB emulated by moto), with passkeys OFF so the
// access key can make the link. Start the stack like the header of passkeys.mjs but without NitroDrp__Auth__Passkeys.
//   node e2e/zip-ios.mjs
import { chromium, devices } from 'playwright'
import { readFileSync } from 'node:fs'

const BASE = (process.env.BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '')
const KEY = process.env.API_KEY ?? 'dev-access-key-change-me'
const results = []
const ok = (pass, message) => {
  results.push(pass)
  console.log(`${pass ? 'PASS' : 'FAIL'} ${message}`)
}
const H = { 'X-Requested-With': 'nitrodrp', 'X-Api-Key': KEY }

const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ userAgent: devices['iPhone 14'].userAgent, viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true, extraHTTPHeaders: { 'X-Client-IP': '10.60.0.1' } })
  const files = [['a.txt', 'alpha'], ['b.txt', 'bravo bravo']]
  const created = await (await ctx.request.post(`${BASE}/api/shares`, { headers: H, data: { files: files.map(([name, c]) => ({ name, size: c.length, contentType: 'text/plain' })), expiresInDays: 7 } })).json()
  const owner = { ...H, 'X-Owner-Key': created.ownerKey }
  for (const [i, f] of created.files.entries()) {
    const url = (await (await ctx.request.post(`${BASE}/api/shares/${created.token}/files/${f.id}/presign`, { headers: owner, data: { partNumbers: [1] } })).json()).urls[0].url
    const put = await ctx.request.put(url, { data: Buffer.from(files[i][1]), headers: { 'Content-Type': 'application/octet-stream' } })
    await ctx.request.post(`${BASE}/api/shares/${created.token}/files/${f.id}/complete`, { headers: owner, data: { parts: [{ partNumber: 1, eTag: put.headers().etag }] } })
  }
  await ctx.request.post(`${BASE}/api/shares/${created.token}/finalize`, { headers: owner })

  const page = await ctx.newPage()
  await page.goto(`${BASE}/d/${created.token}`)
  await page.getByRole('button', { name: /download all/i }).click()
  const dl = await page.waitForEvent('download', { timeout: 15000 })
  const bytes = readFileSync(await dl.path())
  ok(dl.suggestedFilename().endsWith('.zip'), `the phone gets a named zip (${dl.suggestedFilename()})`)
  ok(bytes.slice(0, 2).toString() === 'PK' && bytes.length > 100, 'it is a real zip')
  ok(page.url().includes('/d/'), 'the download page stays open')

  // the zip address, called directly: the size is announced, and it is right
  const link = await (await ctx.request.post(`${BASE}/api/shares/${created.token}/zip-link`, { headers: { 'X-Requested-With': 'nitrodrp' }, data: {} })).json()
  const res = await ctx.request.get(new URL(link.url, BASE).href)
  const body = await res.body()
  ok(Number(res.headers()['content-length']) === body.length, `Content-Length (${res.headers()['content-length']}) matches the ${body.length} bytes sent`)
  ok(/filename="[^"]+\.zip"; filename\*=UTF-8''/.test(res.headers()['content-disposition']), 'the download has a plain filename as well as the encoded one')
} catch (err) {
  ok(false, `unexpected error: ${err.message}`)
} finally {
  await browser.close()
}
const failed = results.filter((r) => !r).length
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.')
process.exit(failed ? 1 : 0)
