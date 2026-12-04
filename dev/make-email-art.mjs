// Draws the pictures the emails use, from the app's own pixel scene, so the email and the app look like one thing.
//   cd web && npx vite --port 5173 &      # the scene's code is loaded from the dev server
//   node dev/make-email-art.mjs           # writes web/public/email/hero.png and dots.png
// Rerun it only if the scene's art changes; the results are committed.
import { chromium } from '../web/node_modules/playwright/index.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:5173'
const OUT = resolve(import.meta.dirname, '../web/public/email')
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(`${BASE}/owner`)
const { hero, dots } = await page.evaluate(async () => {
  const { createScene } = await import('/src/loader/scene.ts')
  const { W, ROAD_Y } = await import('/src/loader/timeline.ts')
  const SCALE = 8 // whole-number steps keep every art pixel a crisp square
  const top = 4 // the scene's frame, trimmed to the sky and the road
  const h = ROAD_Y + 10 - top

  const small = document.createElement('canvas')
  small.width = W
  small.height = 90
  createScene().draw(small.getContext('2d'), 2.4, 48) // the car, mid-boost, a NOS bottle in the HUD
  const big = document.createElement('canvas')
  big.width = W * SCALE
  big.height = h * SCALE
  const g = big.getContext('2d')
  g.imageSmoothingEnabled = false
  g.drawImage(small, 0, top, W, h, 0, 0, big.width, big.height)

  // the app's dotted background, one tile at twice the size (the email shows it at 22px)
  const tile = document.createElement('canvas')
  tile.width = tile.height = 44
  const t = tile.getContext('2d')
  t.fillStyle = '#0a0a0a'
  t.fillRect(0, 0, 44, 44)
  t.fillStyle = 'rgba(245,245,245,0.055)'
  t.beginPath()
  t.arc(1, 1, 1.5, 0, Math.PI * 2)
  t.arc(43, 1, 1.5, 0, Math.PI * 2)
  t.arc(1, 43, 1.5, 0, Math.PI * 2)
  t.arc(43, 43, 1.5, 0, Math.PI * 2)
  t.fill()
  return { hero: big.toDataURL('image/png'), dots: tile.toDataURL('image/png') }
})
writeFileSync(`${OUT}/hero.png`, Buffer.from(hero.split(',')[1], 'base64'))
writeFileSync(`${OUT}/dots.png`, Buffer.from(dots.split(',')[1], 'base64'))
await browser.close()
console.log('wrote hero.png and dots.png to', OUT)
