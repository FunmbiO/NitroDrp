/// <reference lib="webworker" />
// Makes the two JPEG previews of a photo off the main thread, so the page stays smooth while hundreds are made.
import { previewSizes } from './previewSizes'

addEventListener('message', async (e: MessageEvent<{ id: number; file: Blob }>) => {
  const { id, file } = e.data
  try {
    const full = await createImageBitmap(file) // honours the photo's orientation (EXIF) in current browsers
    const out: Blob[] = []
    for (const max of [previewSizes.view, previewSizes.thumb]) {
      const { w, h } = previewSizes.fit(full.width, full.height, max)
      const canvas = new OffscreenCanvas(w, h)
      const g = canvas.getContext('2d')!
      g.imageSmoothingQuality = 'high'
      g.drawImage(full, 0, 0, w, h)
      out.push(await canvas.convertToBlob({ type: 'image/jpeg', quality: max === previewSizes.view ? 0.82 : 0.74 }))
    }
    full.close()
    postMessage({ id, view: out[0], thumb: out[1] })
  } catch {
    postMessage({ id, error: true }) // this browser can't read the format (RAW, HEIC outside Safari): no preview
  }
})
