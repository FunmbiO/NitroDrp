/** Long edge, in pixels, of the two previews: a grid thumbnail and the full-screen viewer image. */
export const previewSizes = {
  thumb: 480,
  view: 2048,
  /** Scales (w, h) down to fit `max` on the long edge; never scales up. */
  fit(w: number, h: number, max: number) {
    const s = Math.min(1, max / Math.max(w, h))
    return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }
  },
}
