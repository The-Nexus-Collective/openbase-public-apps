export const CLOUD_CONNECTORS = ['google_workspace', 'microsoft_365'] as const
export type CloudConnector = (typeof CLOUD_CONNECTORS)[number]

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

function parsed(raw: string): URL | null {
  const text = raw.trim()
  if (!text || text.length > 2_048 || /\s/.test(text)) return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function cloudConnectorOf(raw: string): CloudConnector | null {
  const url = parsed(raw)
  if (!url) return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname
  if ((host === 'docs.google.com' || host === 'drive.google.com') && /\/d\/[\w-]{6,}|\/folders\/[\w-]{6,}|^\/(?:open|uc)$/.test(path)) return 'google_workspace'
  if (host === '1drv.ms' || host === 'onedrive.live.com' || (under(host, 'sharepoint.com') && path.length > 1)) return 'microsoft_365'
  return null
}

export function cloudName(raw: string): string {
  const url = parsed(raw)
  if (!url) return raw
  const last = url.pathname.split('/').filter(Boolean).pop() ?? ''
  let name = last
  try {
    name = decodeURIComponent(last)
  } catch {}
  return /\.[A-Za-z0-9]{1,8}$/.test(name) ? name : url.hostname.replace(/^www\./, '')
}

const GOOGLE_ICONS: Record<string, string> = {
  'application/vnd.google-apps.document': '📝',
  'application/vnd.google-apps.spreadsheet': '📊',
  'application/vnd.google-apps.presentation': '📽️',
  'application/vnd.google-apps.form': '📋',
  'application/vnd.google-apps.drawing': '🖌️',
}

const EXTENSION_ICONS: [RegExp, string][] = [
  [/\.(?:docx?|odt|rtf|txt|md|pages)$/i, '📝'],
  [/\.(?:xlsx?|ods|csv|numbers)$/i, '📊'],
  [/\.(?:pptx?|odp|key)$/i, '📽️'],
  [/\.pdf$/i, '📕'],
  [/\.(?:png|jpe?g|gif|webp|svg|heic|avif)$/i, '🖼️'],
  [/\.(?:mp4|mov|webm|mkv|avi)$/i, '🎬'],
  [/\.(?:mp3|wav|m4a|ogg|flac)$/i, '🎵'],
  [/\.(?:zip|rar|7z|tar|gz)$/i, '🗜️'],
]

export function cloudIcon(file: { kind?: string; mediaType?: string | null; name?: string }): string {
  if (file.kind === 'folder') return '📁'
  const google = file.mediaType ? GOOGLE_ICONS[file.mediaType] : undefined
  if (google) return google
  const media = file.mediaType ?? ''
  if (media.startsWith('image/')) return '🖼️'
  if (media.startsWith('video/')) return '🎬'
  if (media.startsWith('audio/')) return '🎵'
  if (media === 'application/pdf') return '📕'
  return EXTENSION_ICONS.find(([test]) => test.test(file.name ?? ''))?.[1] ?? '📄'
}

export const CLOUD_LABELS: Record<CloudConnector, string> = { google_workspace: 'Google Drive', microsoft_365: 'OneDrive' }
