import { LOGO_SIZE, logoRects } from '../lib/logo'

const base = { 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/**
 * The NitroDrp logo, a NOS bottle carrying an upload arrow, drawn from the same grid as the favicon and the phone
 * icons (src/assets/logo.json). `size` should be a multiple of 24 (24, 48) so every art pixel is a whole number of
 * screen pixels on common displays and the edges stay crisp.
 */
export const LogoMark = ({ size = 48 }: { size?: number }) => (
  <svg width={size} height={size} viewBox={`0 0 ${LOGO_SIZE} ${LOGO_SIZE}`} shapeRendering="crispEdges" aria-hidden="true">
    {logoRects().map((r) => (
      <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
    ))}
  </svg>
)
export const UploadIcon = ({ size = 40 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="1.6" stroke="#C6F432"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
)
export const FileIcon = () => (
  <svg {...base} width="24" height="24" viewBox="0 0 24 24" strokeWidth="1.6" style={{ flex: 'none', color: '#A3A3A3' }}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
)
export const CheckIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="2.4"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
)
export const CloseIcon = () => (
  <svg {...base} width="18" height="18" viewBox="0 0 24 24" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18" /></svg>
)
export const DownloadIcon = ({ size = 20 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="2"><path d="M12 4v12M7 11l5 5 5-5" /><path d="M5 20h14" /></svg>
)
export const BellIcon = ({ size = 20 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="2"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z" /><path d="M10 21h4" /></svg>
)
export const PhotoIcon = ({ size = 24 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="1.6" style={{ flex: 'none' }}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></svg>
)
export const VideoIcon = ({ size = 24 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="1.6" style={{ flex: 'none' }}><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10.5l5-3v9l-5-3" /></svg>
)
export const FolderIcon = ({ size = 20 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
)
export const ShareIcon = ({ size = 20 }: { size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="2"><path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" /></svg>
)
export const PlayIcon = ({ size = 28 }: { size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>
)
export const ChevronIcon = ({ dir = 'right', size = 24 }: { dir?: 'left' | 'right'; size?: number }) => (
  <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth="2.2"><path d={dir === 'right' ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'} /></svg>
)
