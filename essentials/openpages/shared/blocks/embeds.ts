export type Embed = { provider: string; src: string; height: number }

const MAX_URL = 2_048
const VIDEO = 400
const DOCUMENT = 560
const AUDIO = 352
const YOUTUBE = /^[\w-]{11}$/
const NUMBER = /^\d{1,15}$/
const HASH = /^[0-9a-f]{6,40}$/i
const LOOM = /^[0-9a-f]{32}$/i
const FIGMA = /^(?:file|design|proto|board|slides|deck)$/
const FIGMA_KEY = /^[0-9A-Za-z]{10,128}$/
const GOOGLE_ID = /^[\w-]{20,128}$/
const PUBLISHED = /^2PACX-[\w-]{10,200}$/
const CODEPEN_USER = /^[\w-]{1,64}$/
const CODEPEN_PEN = /^[A-Za-z0-9]{3,32}$/
const MIRO = /^[\w-]{6,40}=$/
const SPOTIFY = /^(?:track|album|playlist|episode|show|artist)$/
const SPOTIFY_ID = /^[0-9A-Za-z]{22}$/
const SPOTIFY_LOCALE = /^intl-[a-z]{2}(?:-[a-z]{2})?$/i
const TWEET = /^\d{5,25}$/
const TWEET_USER = /^\w{1,15}$/
const TYPEFORM = /^[A-Za-z0-9]{4,16}$/
const TYPEFORM_HOST = /^(?:[a-z0-9-]{1,63}\.)?typeform\.com$/
const TALLY = /^[A-Za-z0-9]{4,16}$/
const GIST_USER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const GIST = /^[0-9a-f]{20,40}$/i
const EXCALIDRAW = /^json=([A-Za-z0-9_-]{10,64}),([A-Za-z0-9_-]{10,64})$/
const WHIMSICAL = /(?:^|-)([1-9A-HJ-NP-Za-km-z]{16,24})$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_ORG = /^[\w-]{1,64}$/
const HEX_APP = /^[\w-]{6,128}$/
const AMPLITUDE = /^[A-Za-z0-9-]{6,64}$/
const TIME = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s?)?$/
const PLACE = /^@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?),(\d{1,2}(?:\.\d+)?)z$/

function parsed(raw: string): URL | null {
  const text = raw.trim()
  if (!text || text.length > MAX_URL || /[\s\u0000-\u001f]/.test(text)) return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.username || url.password || url.port) return null
    return url
  } catch {
    return null
  }
}

const host = (url: URL) => url.hostname.toLowerCase().replace(/^(?:www|m)\./, '')
const parts = (url: URL) => url.pathname.split('/').filter(Boolean)

function seconds(value: string | null): number {
  const m = value ? TIME.exec(value) : null
  if (!m) return 0
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

function youtube(url: URL): Embed | null {
  const at = host(url)
  const path = parts(url)
  let id: string | undefined
  if (at === 'youtu.be') id = path[0]
  else if (at === 'youtube.com' || at === 'youtube-nocookie.com' || at === 'music.youtube.com') {
    if (path[0] === 'watch') id = url.searchParams.get('v') ?? undefined
    else if (path[0] === 'embed' || path[0] === 'shorts' || path[0] === 'live' || path[0] === 'v') id = path[1]
  }
  if (!id || !YOUTUBE.test(id)) return null
  const start = seconds(url.searchParams.get('t') ?? url.searchParams.get('start'))
  return { provider: 'YouTube', src: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`, height: VIDEO }
}

function vimeo(url: URL): Embed | null {
  const at = host(url)
  const path = parts(url)
  const [id, hash] = at === 'player.vimeo.com' && path[0] === 'video' ? [path[1], url.searchParams.get('h') ?? undefined] : at === 'vimeo.com' ? [path[0], path[1]] : []
  if (!id || !NUMBER.test(id)) return null
  return { provider: 'Vimeo', src: `https://player.vimeo.com/video/${id}${hash && HASH.test(hash) ? `?h=${hash}` : ''}`, height: VIDEO }
}

function loom(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'loom.com' || (path[0] !== 'share' && path[0] !== 'embed') || !path[1] || !LOOM.test(path[1])) return null
  return { provider: 'Loom', src: `https://www.loom.com/embed/${path[1]}`, height: VIDEO }
}

function figma(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'figma.com' || !path[0] || !FIGMA.test(path[0]) || !path[1] || !FIGMA_KEY.test(path[1])) return null
  const node = url.searchParams.get('node-id')
  const clean = `https://www.figma.com/${path[0]}/${path[1]}${node && /^[\w:-]{1,40}$/.test(node) ? `?node-id=${encodeURIComponent(node)}` : ''}`
  return { provider: 'Figma', src: `https://www.figma.com/embed?embed_host=openpages&url=${encodeURIComponent(clean)}`, height: DOCUMENT }
}

function maps(url: URL): Embed | null {
  const at = host(url)
  const path = parts(url)
  const google = at === 'google.com' || /^google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(at)
  if (!(google && path[0] === 'maps') && at !== 'maps.google.com') return null
  const rest = at === 'maps.google.com' ? path : path.slice(1)
  const pb = /(?:^\?|&)pb=([^&]*)/.exec(url.search)?.[1]
  if (rest[0] === 'embed' && pb && /^[\w!.:,%*+-]{1,2000}$/.test(pb)) return { provider: 'Google Maps', src: `https://www.google.com/maps/embed?pb=${pb}`, height: DOCUMENT }
  let query = url.searchParams.get('q') ?? url.searchParams.get('query') ?? ''
  let zoom = ''
  if (!query && (rest[0] === 'place' || rest[0] === 'search') && rest[1]) query = decodeURIComponent(rest[1]).replace(/\+/g, ' ')
  const spot = rest.map((p) => PLACE.exec(p)).find(Boolean)
  if (spot) {
    zoom = String(Math.round(Number(spot[3])))
    if (!query) query = `${spot[1]},${spot[2]}`
  }
  query = query.trim().slice(0, 300)
  if (!query) return null
  return { provider: 'Google Maps', src: `https://maps.google.com/maps?q=${encodeURIComponent(query)}${zoom ? `&z=${zoom}` : ''}&output=embed`, height: DOCUMENT }
}

const GOOGLE_KINDS: Record<string, { provider: string; view: string; published: string }> = {
  document: { provider: 'Google Docs', view: 'preview', published: 'pub?embedded=true' },
  spreadsheets: { provider: 'Google Sheets', view: 'preview', published: 'pubhtml?widget=true&headers=false' },
  presentation: { provider: 'Google Slides', view: 'embed', published: 'embed' },
}

function google(url: URL): Embed | null {
  const path = parts(url)
  const kind = Object.hasOwn(GOOGLE_KINDS, path[0] ?? '') ? GOOGLE_KINDS[path[0]!]! : null
  if (host(url) !== 'docs.google.com' || !kind || path[1] !== 'd' || !path[2]) return null
  if (path[2] === 'e' && path[3] && PUBLISHED.test(path[3])) return { provider: kind.provider, src: `https://docs.google.com/${path[0]}/d/e/${path[3]}/${kind.published}`, height: DOCUMENT }
  if (!GOOGLE_ID.test(path[2])) return null
  return { provider: kind.provider, src: `https://docs.google.com/${path[0]}/d/${path[2]}/${kind.view}`, height: DOCUMENT }
}

function codepen(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'codepen.io' || !path[0] || !CODEPEN_USER.test(path[0]) || !['pen', 'full', 'details', 'embed'].includes(path[1] ?? '') || !path[2] || !CODEPEN_PEN.test(path[2])) return null
  return { provider: 'CodePen', src: `https://codepen.io/${path[0]}/embed/${path[2]}?default-tab=result`, height: VIDEO }
}

function miro(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'miro.com' || path[0] !== 'app' || (path[1] !== 'board' && path[1] !== 'live-embed') || !path[2] || !MIRO.test(path[2])) return null
  return { provider: 'Miro', src: `https://miro.com/app/live-embed/${path[2]}/`, height: DOCUMENT }
}

function spotify(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'open.spotify.com') return null
  const rest = path[0] === 'embed' ? path.slice(1) : SPOTIFY_LOCALE.test(path[0] ?? '') ? path.slice(1) : path
  if (!rest[0] || !SPOTIFY.test(rest[0]) || !rest[1] || !SPOTIFY_ID.test(rest[1])) return null
  return { provider: 'Spotify', src: `https://open.spotify.com/embed/${rest[0]}/${rest[1]}`, height: rest[0] === 'track' || rest[0] === 'episode' ? 152 : AUDIO }
}

function tweet(url: URL): Embed | null {
  const path = parts(url)
  const at = host(url)
  if ((at !== 'twitter.com' && at !== 'x.com') || !path[0] || !TWEET_USER.test(path[0]) || path[1] !== 'status' || !path[2] || !TWEET.test(path[2])) return null
  return { provider: 'X', src: `https://platform.twitter.com/embed/Tweet.html?id=${path[2]}&dnt=true`, height: DOCUMENT }
}

function typeform(url: URL): Embed | null {
  const path = parts(url)
  if (!TYPEFORM_HOST.test(host(url)) || path[0] !== 'to' || !path[1] || !TYPEFORM.test(path[1])) return null
  return { provider: 'Typeform', src: `https://form.typeform.com/to/${path[1]}`, height: DOCUMENT }
}

function tally(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'tally.so' || (path[0] !== 'r' && path[0] !== 'embed') || !path[1] || !TALLY.test(path[1])) return null
  return { provider: 'Tally', src: `https://tally.so/embed/${path[1]}?transparentBackground=1`, height: DOCUMENT }
}

function gist(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'gist.github.com' || path.length !== 2 || !GIST_USER.test(path[0]!) || !GIST.test(path[1]!)) return null
  return { provider: 'GitHub Gist', src: `https://gist.github.com/${path[0]}/${path[1]}.pibb`, height: DOCUMENT }
}

function excalidraw(url: URL): Embed | null {
  const scene = EXCALIDRAW.exec(url.hash.slice(1))
  if (host(url) !== 'excalidraw.com' || parts(url).length || !scene) return null
  return { provider: 'Excalidraw', src: `https://excalidraw.com/#json=${scene[1]},${scene[2]}`, height: DOCUMENT }
}

function whimsical(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'whimsical.com' || !path.length || path.length > 2) return null
  const id = WHIMSICAL.exec(path.at(-1)!)?.[1]
  if (!id || (path.length === 2 && path[0] !== 'embed' && !/^[\w-]{1,64}$/.test(path[0]!))) return null
  return { provider: 'Whimsical', src: `https://whimsical.com/embed/${id}`, height: DOCUMENT }
}

function pitch(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'pitch.com' || (path[0] !== 'public' && path[0] !== 'embed') || !path[1] || !UUID.test(path[1])) return null
  return { provider: 'Pitch', src: `https://pitch.com/embed/${path[1].toLowerCase()}`, height: DOCUMENT }
}

function hex(url: URL): Embed | null {
  const path = parts(url)
  if (host(url) !== 'app.hex.tech' || !path[0] || !HEX_ORG.test(path[0]) || path[1] !== 'app' || !path[2] || !HEX_APP.test(path[2])) return null
  return { provider: 'Hex', src: `https://app.hex.tech/${path[0]}/app/${path[2]}/latest?embedded=true`, height: DOCUMENT }
}

function amplitude(url: URL): Embed | null {
  const path = parts(url)
  const rest = path[2] === 'embed' ? path.slice(3) : path.slice(2)
  if (host(url) !== 'app.amplitude.com' || path[0] !== 'analytics' || path[1] !== 'share' || rest.length !== 1 || !AMPLITUDE.test(rest[0]!)) return null
  return { provider: 'Amplitude', src: `https://app.amplitude.com/analytics/share/embed/${rest[0]}`, height: DOCUMENT }
}

const PROVIDERS = [youtube, vimeo, loom, figma, maps, google, codepen, miro, spotify, tweet, typeform, tally, gist, excalidraw, whimsical, pitch, hex, amplitude]

export function embedOf(raw: string): Embed | null {
  const url = parsed(raw)
  if (!url) return null
  for (const provider of PROVIDERS) {
    const found = provider(url)
    if (found) return found
  }
  return null
}

export const EMBED_FRAMES = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
  'https://www.loom.com',
  'https://www.figma.com',
  'https://www.google.com',
  'https://maps.google.com',
  'https://docs.google.com',
  'https://codepen.io',
  'https://miro.com',
  'https://open.spotify.com',
  'https://platform.twitter.com',
  'https://form.typeform.com',
  'https://tally.so',
  'https://gist.github.com',
  'https://excalidraw.com',
  'https://whimsical.com',
  'https://pitch.com',
  'https://app.hex.tech',
  'https://app.amplitude.com',
]
export const EMBED_PROVIDERS = ['YouTube', 'Vimeo', 'Loom', 'Figma', 'Google Maps', 'Google Docs', 'Google Sheets', 'Google Slides', 'CodePen', 'Miro', 'Spotify', 'X', 'Typeform', 'Tally', 'GitHub Gist', 'Excalidraw', 'Whimsical', 'Pitch', 'Hex', 'Amplitude']

const EMBED_LINK = /\[([^\]\n]*)\]\(<?(https?:\/\/[^\s<>]+?)>? "embed"\)/g

export function framedEmbeds(markdown: string): string {
  return markdown.replace(EMBED_LINK, (all, label: string, url: string) => {
    const found = embedOf(url)
    return found ? `[${label}](${found.src} "embed")` : all
  })
}
