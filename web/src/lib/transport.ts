import { demo } from './demoInstance'
import { xhrPutPart } from './upload'

/** Where part bytes go: S3 via presigned URL normally, a simulation in demo mode. */
export const putPart = demo ? demo.putPart : xhrPutPart

/** Uploads one preview JPEG to its presigned URL. */
async function httpPutPreview(url: string, body: Blob): Promise<void> {
  const res = await fetch(url, { method: 'PUT', body, headers: { 'Content-Type': 'image/jpeg' } })
  if (!res.ok) throw new Error(`Preview upload failed (${res.status})`)
}
export const putPreview = demo ? demo.putPreview : httpPutPreview
