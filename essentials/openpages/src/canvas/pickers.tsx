import type { FileRef } from '@openbase/app-sdk'
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type PointerEvent, type ReactNode } from 'react'
import { useWords, type Words } from './words'

export type CustomEmoji = { id: string; name: string; file: string }
type Entry = { emoji: string; skins: boolean; words: string }

const TONES = ['', '\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}']
const TONE_KEY = 'openpages.skinTone'
const CATEGORY_ICONS: Record<string, string> = { people: '😀', nature: '🐻', foods: '🍔', activity: '⚽', places: '🚗', objects: '💡', symbols: '🔣', flags: '🏁' }
export const ICON_COLORS: Record<string, string> = {
  gray: '#787774',
  brown: '#9f6b53',
  orange: '#d9730d',
  yellow: '#cb912f',
  green: '#448361',
  blue: '#337ea9',
  purple: '#9065b0',
  pink: '#c14c8a',
  red: '#d44c47',
  black: '#37352f',
}
export const COVER_COLORS = ['#e03e3e', '#d9730d', '#dfab01', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#9b9a97', '#37352f']
export const COVER_GRADIENTS: [string, string][] = [
  ['#ff9a8b', '#ff6a88'],
  ['#fbc2eb', '#a6c1ee'],
  ['#84fab0', '#8fd3f4'],
  ['#a1c4fd', '#c2e9fb'],
  ['#fddb92', '#d1fdff'],
  ['#f6d365', '#fda085'],
  ['#667eea', '#764ba2'],
  ['#43e97b', '#38f9d7'],
  ['#30cfd0', '#330867'],
  ['#0f2027', '#2c5364'],
]

type PickerData = { entries: { id: string; entries: Entry[] }[]; every: Entry[]; starters: string[]; icons: [string, string][] }

let data: PickerData | null = null
let loading: Promise<PickerData> | null = null

function pickerData(): Promise<PickerData> {
  loading ??= Promise.all([import('./emoji-data'), import('./icon-data')]).then(
    ([emoji, icons]) => {
      const entries = emoji.EMOJI_CATEGORIES.map((c) => ({
        id: c.id,
        entries: c.entries.split('\n').map((line) => {
          const [emoji = '', skins = '0', words = ''] = line.split('\t')
          return { emoji, skins: skins === '1', words }
        }),
      }))
      const every = entries.flatMap((c) => c.entries)
      const starters = entries.filter((c) => c.id !== 'flags' && c.id !== 'people').flatMap((c) => c.entries).map((e) => e.emoji)
      data = { entries, every, starters, icons: icons.ICONS }
      return data
    },
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

function usePickerData(): PickerData | null {
  const [ready, setReady] = useState(data)
  useEffect(() => {
    if (!ready) void pickerData().then(setReady, () => {})
  }, [ready])
  return ready
}

function matchingIn(from: PickerData, query: string): Entry[] {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return []
  return from.every.filter((e) => e.words.includes(wanted))
}

const starterIn = (from: PickerData, pick = Math.random) => from.starters[Math.floor(pick() * from.starters.length)] ?? '📄'

function catLabel(words: Words, id: string): string {
  const label = words[`cat_${id}` as keyof Words]
  return typeof label === 'string' ? label : id
}

export function withTone(emoji: string, tone: number): string {
  const mod = TONES[tone]
  if (!mod) return emoji
  const [first, ...rest] = [...emoji]
  return `${first}${mod}${rest.filter((c, i) => !(i === 0 && c === '️')).join('')}`
}

export async function matching(query: string): Promise<Entry[]> {
  return query.trim() ? matchingIn(await pickerData(), query) : []
}

export const randomEmoji = async (pick = Math.random) => starterIn(await pickerData(), pick)

export function iconSvg(markup: string, color: string, size = 24): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${markup}</svg>`
}

function savedTone(): number {
  try {
    const n = Number(localStorage.getItem(TONE_KEY))
    return Number.isInteger(n) && n >= 0 && n < TONES.length ? n : 0
  } catch {
    return 0
  }
}

function keepTone(n: number): void {
  try {
    localStorage.setItem(TONE_KEY, String(n))
  } catch {
    return
  }
}

async function canvasPng(width: number, height: number, draw: (c: CanvasRenderingContext2D) => Promise<void> | void): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')
  if (!c) throw new Error('no canvas')
  await draw(c)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no picture'))), 'image/png'))
}

export function iconPicture(markup: string, color: string): Promise<Blob> {
  return canvasPng(256, 256, async (c) => {
    const url = URL.createObjectURL(new Blob([iconSvg(markup, color, 256)], { type: 'image/svg+xml' }))
    try {
      const img = new Image()
      await new Promise<void>((done, fail) => {
        img.onload = () => done()
        img.onerror = () => fail(new Error('no icon'))
        img.src = url
      })
      c.drawImage(img, 16, 16, 224, 224)
    } finally {
      URL.revokeObjectURL(url)
    }
  })
}

export function coverPicture(fill: string | [string, string]): Promise<Blob> {
  return canvasPng(1500, 600, (c) => {
    if (typeof fill === 'string') c.fillStyle = fill
    else {
      const g = c.createLinearGradient(0, 0, 1500, 600)
      g.addColorStop(0, fill[0])
      g.addColorStop(1, fill[1])
      c.fillStyle = g
    }
    c.fillRect(0, 0, 1500, 600)
  })
}

export const randomCover = (pick = Math.random): string | [string, string] => {
  const all: (string | [string, string])[] = [...COVER_COLORS, ...COVER_GRADIENTS]
  return all[Math.floor(pick() * all.length)] ?? COVER_COLORS[0]!
}

function CustomCell({ emoji, src, onPick }: { emoji: CustomEmoji; src: string | null; onPick: () => void }) {
  return (
    <button type="button" role="option" aria-selected={false} className="emoji-cell custom-emoji" title={`:${emoji.name}:`} aria-label={emoji.name} onClick={onPick}>
      {src ? <img src={src} alt="" /> : null}
    </button>
  )
}

type IconPickerProps = {
  hasIcon: boolean
  busy: boolean
  custom: CustomEmoji[]
  customUrls: Record<string, string>
  onEmoji: (emoji: string) => void
  onCustom: (emoji: CustomEmoji) => void
  onIcon: (picture: Blob, name: string) => void
  onUpload: () => void
  onRemove: () => void
  onManageEmoji?: () => void
}

function Tabs<T extends string>({ tabs, value, onChange, end }: { tabs: { id: T; label: string }[]; value: T; onChange: (to: T) => void; end?: ReactNode }) {
  return (
    <div className="picker-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={`picker-tab${value === t.id ? ' on' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
      <span className="picker-tabs-end">{end}</span>
    </div>
  )
}

function EmojiTab({ words, custom, customUrls, onEmoji, onCustom, onManageEmoji }: Pick<IconPickerProps, 'custom' | 'customUrls' | 'onEmoji' | 'onCustom' | 'onManageEmoji'> & { words: Words }) {
  const loaded = usePickerData()
  const [query, setQuery] = useState('')
  const [tone, setTone] = useState(savedTone)
  const [toning, setToning] = useState(false)
  const cells = useRef<HTMLDivElement>(null)
  const found = useMemo(() => (loaded ? matchingIn(loaded, query) : []), [loaded, query])
  const lowered = query.trim().toLowerCase()
  const customFound = lowered ? custom.filter((e) => e.name.includes(lowered)) : custom
  const pick = (e: Entry) => onEmoji(e.skins ? withTone(e.emoji, tone) : e.emoji)
  const jump = (id: string) => cells.current?.querySelector(`[data-category="${id}"]`)?.scrollIntoView({ block: 'start' })
  const grid = (list: Entry[]) => (
    <div className="emoji-cells">
      {list.map((e) => (
        <button key={e.emoji} type="button" role="option" aria-selected={false} className="emoji-cell" title={e.words.split(' ').slice(0, 3).join(' ')} onClick={() => pick(e)}>
          {e.skins ? withTone(e.emoji, tone) : e.emoji}
        </button>
      ))}
    </div>
  )
  const customs = customFound.length ? (
    <div className="emoji-cells">
      {customFound.map((e) => (
        <CustomCell key={e.id} emoji={e} src={customUrls[e.file] ?? null} onPick={() => onCustom(e)} />
      ))}
    </div>
  ) : null
  return (
    <>
      <div className="picker-row">
        <input className="picker-filter" type="search" value={query} placeholder={words.filterIcons} aria-label={words.filterIcons} onChange={(ev: ChangeEvent<HTMLInputElement>) => setQuery(ev.target.value)} autoFocus />
        <button type="button" className="picker-square" title={words.randomIcon} aria-label={words.randomIcon} disabled={!loaded} onClick={() => loaded && onEmoji(starterIn(loaded))}>
          🎲
        </button>
        <span className="picker-tone">
          <button type="button" className="picker-square" title={words.skinTone} aria-label={words.skinTone} aria-expanded={toning} onClick={() => setToning((v) => !v)}>
            {withTone('✋', tone)}
          </button>
          {toning ? (
            <span className="picker-tones">
              {TONES.map((_, i) => (
                <button key={i} type="button" className="picker-square" aria-pressed={tone === i} onClick={() => {
                  setTone(i)
                  keepTone(i)
                  setToning(false)
                }}>
                  {withTone('✋', i)}
                </button>
              ))}
            </span>
          ) : null}
        </span>
      </div>
      <div className="emoji-scroll" ref={cells} role="listbox">
        {lowered ? (
          found.length || customs ? (
            <>
              {customs}
              {grid(found.slice(0, 400))}
            </>
          ) : (
            <p className="picker-empty">{words.noIconMatches}</p>
          )
        ) : (
          <>
            <div className="picker-section" data-category="custom">
              <span>{words.cat_custom}</span>
              {onManageEmoji ? (
                <button type="button" className="head-button" onClick={onManageEmoji}>
                  {words.addEmoji}
                </button>
              ) : null}
            </div>
            {customs}
            {(loaded?.entries ?? []).map((c) => (
              <div key={c.id}>
                <div className="picker-section" data-category={c.id}>
                  <span>{catLabel(words, c.id)}</span>
                </div>
                {grid(c.entries)}
              </div>
            ))}
          </>
        )}
      </div>
      {lowered ? null : (
        <div className="picker-categories">
          <button type="button" className="picker-square" title={words.cat_custom} aria-label={words.cat_custom} onClick={() => jump('custom')}>
            ★
          </button>
          {(loaded?.entries ?? []).map((c) => (
            <button key={c.id} type="button" className="picker-square" title={catLabel(words, c.id)} aria-label={catLabel(words, c.id)} onClick={() => jump(c.id)}>
              {CATEGORY_ICONS[c.id] ?? '•'}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function IconsTab({ words, busy, onIcon }: { words: Words; busy: boolean; onIcon: IconPickerProps['onIcon'] }) {
  const icons = usePickerData()?.icons ?? []
  const [query, setQuery] = useState('')
  const [color, setColor] = useState<keyof typeof ICON_COLORS>('gray')
  const lowered = query.trim().toLowerCase()
  const shown = lowered ? icons.filter(([name]) => name.includes(lowered)) : icons
  const hex = ICON_COLORS[color] ?? '#787774'
  const pick = ([name, markup]: [string, string]) => {
    void iconPicture(markup, hex).then((blob) => onIcon(blob, `${name}.png`), () => {})
  }
  return (
    <>
      <div className="picker-row">
        <input className="picker-filter" type="search" value={query} placeholder={words.filterIcons} aria-label={words.filterIcons} onChange={(ev: ChangeEvent<HTMLInputElement>) => setQuery(ev.target.value)} autoFocus />
        <button type="button" className="picker-square" title={words.randomIcon} aria-label={words.randomIcon} disabled={busy} onClick={() => {
          const one = icons[Math.floor(Math.random() * icons.length)]
          if (one) pick(one)
        }}>
          🎲
        </button>
      </div>
      <div className="picker-colors" role="radiogroup" aria-label={words.iconColor}>
        {Object.entries(ICON_COLORS).map(([name, value]) => (
          <button key={name} type="button" role="radio" aria-checked={color === name} aria-label={name} className={`picker-swatch${color === name ? ' on' : ''}`} style={{ background: value }} onClick={() => setColor(name)} />
        ))}
      </div>
      <div className="emoji-scroll" role="listbox">
        {shown.length ? (
          <div className="emoji-cells">
            {shown.map((icon) => (
              <button key={icon[0]} type="button" role="option" aria-selected={false} className="emoji-cell icon-cell" title={icon[0]} aria-label={icon[0]} disabled={busy} onClick={() => pick(icon)} dangerouslySetInnerHTML={{ __html: iconSvg(icon[1], hex) }} />
            ))}
          </div>
        ) : (
          <p className="picker-empty">{words.noIconMatches}</p>
        )}
      </div>
    </>
  )
}

export function IconPicker(props: IconPickerProps) {
  const words = useWords()
  const [tab, setTab] = useState<'emoji' | 'icons' | 'upload'>('emoji')
  return (
    <div className="icon-picker" onMouseDown={(e) => {
      if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault()
    }}>
      <Tabs
        tabs={[
          { id: 'emoji', label: words.emojiTab },
          { id: 'icons', label: words.iconsTab },
          { id: 'upload', label: words.uploadTab },
        ]}
        value={tab}
        onChange={setTab}
        end={props.hasIcon ? (
          <button type="button" className="head-button" onClick={props.onRemove}>
            {words.removeIcon}
          </button>
        ) : null}
      />
      {tab === 'emoji' ? <EmojiTab words={words} custom={props.custom} customUrls={props.customUrls} onEmoji={props.onEmoji} onCustom={props.onCustom} onManageEmoji={props.onManageEmoji} /> : null}
      {tab === 'icons' ? <IconsTab words={words} busy={props.busy} onIcon={props.onIcon} /> : null}
      {tab === 'upload' ? (
        <div className="picker-upload">
          <button type="button" className="picker-wide" disabled={props.busy} onClick={props.onUpload}>
            {words.uploadPicture}
          </button>
          <p className="picker-empty">{words.uploadHint}</p>
        </div>
      ) : null}
    </div>
  )
}

export function CoverPicker({ busy, onFill, onUpload, onLink, onRemove }: { busy: boolean; onFill: (fill: string | [string, string]) => void; onUpload: () => void; onLink: (url: string) => void; onRemove: () => void }) {
  const words = useWords()
  const [tab, setTab] = useState<'gallery' | 'upload' | 'link'>('gallery')
  const [url, setUrl] = useState('')
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    const address = url.trim()
    if (/^https?:\/\/\S+$/i.test(address)) onLink(address)
  }
  return (
    <div className="cover-picker">
      <Tabs
        tabs={[
          { id: 'gallery', label: words.coverGallery },
          { id: 'upload', label: words.uploadTab },
          { id: 'link', label: words.coverLink },
        ]}
        value={tab}
        onChange={setTab}
        end={
          <button type="button" className="head-button" onClick={onRemove}>
            {words.removeIcon}
          </button>
        }
      />
      {tab === 'gallery' ? (
        <div className="cover-gallery">
          <div className="picker-section">
            <span>{words.coverColors}</span>
          </div>
          <div className="cover-swatches">
            {COVER_COLORS.map((c) => (
              <button key={c} type="button" className="cover-swatch" aria-label={c} disabled={busy} style={{ background: c }} onClick={() => onFill(c)} />
            ))}
          </div>
          <div className="picker-section">
            <span>{words.coverGradients}</span>
          </div>
          <div className="cover-swatches">
            {COVER_GRADIENTS.map((g) => (
              <button key={g.join()} type="button" className="cover-swatch" aria-label={g.join(' → ')} disabled={busy} style={{ background: `linear-gradient(135deg, ${g[0]}, ${g[1]})` }} onClick={() => onFill(g)} />
            ))}
          </div>
        </div>
      ) : null}
      {tab === 'upload' ? (
        <div className="picker-upload">
          <button type="button" className="picker-wide" disabled={busy} onClick={onUpload}>
            {words.uploadPicture}
          </button>
        </div>
      ) : null}
      {tab === 'link' ? (
        <form className="picker-upload" onSubmit={submit}>
          <input className="picker-filter" type="url" value={url} placeholder="https://…" aria-label={words.coverLinkHint} onChange={(ev) => setUrl(ev.target.value)} autoFocus />
          <button type="submit" className="picker-wide" disabled={busy || !/^https?:\/\/\S+$/i.test(url.trim())}>
            {words.coverLinkSubmit}
          </button>
          <p className="picker-empty">{words.coverLinkHint}</p>
        </form>
      ) : null}
    </div>
  )
}

export function useCoverDrag(start: number, onDone: (y: number) => void) {
  const [y, setY] = useState(start)
  const drag = useRef<{ from: number; at: number; height: number } | null>(null)
  useEffect(() => setY(start), [start])
  const down = (ev: PointerEvent<HTMLElement>) => {
    drag.current = { from: ev.clientY, at: y, height: ev.currentTarget.getBoundingClientRect().height || 1 }
    ev.currentTarget.setPointerCapture?.(ev.pointerId)
  }
  const move = (ev: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    setY(Math.round(Math.min(100, Math.max(0, d.at - ((ev.clientY - d.from) / d.height) * 100))))
  }
  const up = () => {
    drag.current = null
  }
  return { y, setY, handlers: { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up }, save: () => onDone(y) }
}
