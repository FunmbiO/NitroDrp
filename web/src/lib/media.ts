/** What kind of thing a file is, from its name. Matches the server's MediaKinds. */
export type MediaKind = 'photo' | 'raw' | 'video' | 'file'

const PHOTO = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff'])
const RAW = new Set(['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2', 'srw', 'pef', '3fr', 'iiq', 'x3f'])
const VIDEO = new Set(['mp4', 'mov', 'm4v', 'webm', 'avi', 'mkv', 'mts', 'm2ts', '3gp', 'hevc'])

export const extOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')

export function kindOf(name: string): MediaKind {
  const e = extOf(name)
  if (PHOTO.has(e)) return 'photo'
  if (RAW.has(e)) return 'raw'
  if (VIDEO.has(e)) return 'video'
  return 'file'
}

/**
 * The formats a phone's photo library takes as they are. Only these get "Save to Photos": anything else would be
 * offered a save that fails, or quietly lands in Files.
 */
const PHOTO_LIBRARY: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v',
}

/** The type to hand the share sheet, or null if this file doesn't belong in a photo library. */
export const photoLibraryType = (name: string): string | null => PHOTO_LIBRARY[extOf(name)] ?? null
