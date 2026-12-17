import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { categoryOf, typeName } from '../../../src/item-types'
import { monogram } from '../../../src/monogram'
import { BrandIcon } from '../BrandIcon'
import { INLINE_UNLOCK_MS } from '../inline-unlock'
import { inlineUnlockId } from '../frames/location'
import { CLIPBOARD_CHOICES, IDLE_CHOICES, MAX_SEARCH_QUERY, type Settings as SettingsValues } from '../config'
import type { Blocked, CopyField, Detail, Entry } from '../keyring'
import type { Responses, State, WorkspaceState } from '../messages'
import { duration, translator, type T } from '../strings'
import { website } from '../website'
import { ask, Refused } from './ask'
import { IconButton } from './IconButton'
import { NewItem } from './NewItem'
import { groupedCode, remainingText, secondsRemaining, watchCode } from './code-clock'

type Language = ReturnType<typeof translator>['language']
type Verifiable = Extract<Blocked, { kind: 'verify' }>
type View = { name: 'home' } | { name: 'new' } | { name: 'item'; id: string } | { name: 'verify'; blocked: Verifiable } | { name: 'settings' } | { name: 'unlock'; workspace: string }
type Ctx = { t: T; language: Language; state: State; names: Record<string, string> }

const codeOf = (error: unknown) => (error instanceof Refused ? error.message : 'failed')

function problem(code: string, ctx: Pick<Ctx, 't' | 'names'>): string {
  const { t, names } = ctx
  if (code.startsWith('needs_connect:')) {
    const slug = code.slice('needs_connect:'.length)
    return t('needsConnect', { workspace: names[slug] ?? slug })
  }
  const known: Record<string, Parameters<T>[0]> = {
    cancelled: 'cancelled',
    offline: 'offline',
    app_missing: 'appMissing',
    not_found: 'requestNotFound',
    clipboard_failed: 'clipboardFailed',
    no_profile: 'noProfile',
    inconsistent: 'keyInconsistent',
  }
  return t(known[code] ?? 'somethingWrong')
}

function Banner({ tone, children }: { tone: 'info' | 'danger'; children: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

type Notice = { text: string } | null

function CopyToast({ notice }: { notice: Notice }) {
  return (
    <div className="copy-toast-region" role="status" aria-atomic="true">
      {notice && <div className="copy-toast">{notice.text}</div>}
    </div>
  )
}

function useCopyToast({ t, language }: Ctx, failed: (error: unknown) => void) {
  const [notice, setNotice] = useState<Notice>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  async function copy(id: string, field: string) {
    setNotice(null)
    try {
      const { seconds } = await ask({ type: 'copy', id, field })
      setNotice({ text: seconds ? t('copied', { time: duration(seconds, language, 'in') }) : t('copiedOnly') })
    } catch (error) {
      failed(error)
    }
  }
  return { notice, copy, clear: () => setNotice(null) }
}

function Header({ title, subtitle, avatar, children, onBack, wrapTitle, t }: { title: string; subtitle?: string; avatar?: string; children?: ReactNode; onBack?: () => void; wrapTitle?: boolean; t: T }) {
  return (
    <header className="header">
      {onBack && <IconButton icon="back" label={t('back')} onClick={onBack} />}
      {avatar ? <span className="item-avatar" aria-hidden="true">{avatar}</span> : <BrandIcon decorative={title === t('vault')} />}
      <div className="header-title">
        <h1 className={wrapTitle ? "header-title-wrap" : undefined}>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      <div className="header-actions">{children}</div>
    </header>
  )
}

function Connect({ ctx, onConnected, again }: { ctx: Ctx; onConnected: () => void; again?: boolean }) {
  const { t } = ctx
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function connect() {
    setBusy(true)
    setError('')
    try {
      await ask({ type: 'connect' })
      onConnected()
    } catch (e) {
      setError(problem(codeOf(e), ctx))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card">
      <h2>{t('connectTitle')}</h2>
      <p className="muted">{t('connectText')}</p>
      {error && <Banner tone="danger">{error}</Banner>}
      <button type="button" className="button button-primary" disabled={busy} onClick={() => void connect()}>
        {again ? t('connectAgain') : t('connect')}
      </button>
    </section>
  )
}

function Reconnect({ ctx, workspaces, onConnected }: { ctx: Ctx; workspaces: WorkspaceState[]; onConnected: () => void }) {
  const [error, setError] = useState('')
  if (!workspaces.length) return null
  async function connect() {
    setError('')
    try {
      await ask({ type: 'connect' })
      onConnected()
    } catch (e) {
      setError(problem(codeOf(e), ctx))
    }
  }
  return (
    <>
      {workspaces.map((w) => (
        <Banner key={w.slug} tone="info">
          <span>{ctx.t('needsConnect', { workspace: w.name })}</span>
          <button type="button" className="button button-small" onClick={() => void connect()}>
            {ctx.t('connectAgain')}
          </button>
        </Banner>
      ))}
      {error && <Banner tone="danger">{error}</Banner>}
    </>
  )
}

let pairingTried = false

function Unlock({ ctx, onUnlocked, reload, onSettings, workspace, onBack, returnToField = false }: {
  ctx: Ctx; onUnlocked: (notice: string) => void; reload: () => void; onSettings?: () => void
  workspace?: WorkspaceState; onBack?: () => void; returnToField?: boolean
}) {
  const { t, state, language, names } = ctx
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)
  const [error, setError] = useState('')
  const [paired, setPaired] = useState<Responses['pairedUnlock']['paired'] | null>(null)
  const [waitingForMac, setWaitingForMac] = useState(false)
  const time = duration(state.settings.idleMinutes * 60, language, 'after')
  const withMac = useCallback(async (explicit = false) => {
    if (explicit) {
      setWaitingForMac(true)
      setPaired(null)
    }
    try {
      const result = await ask({ type: 'pairedUnlock', explicit })
      if (result.unlocked.length) onUnlocked('')
      else if (explicit || ['needs_unlock', 'denied', 'unrecognized'].includes(result.paired)) setPaired(result.paired)
    } catch {
      if (explicit) setPaired('unavailable')
    } finally {
      if (explicit) setWaitingForMac(false)
    }
  }, [onUnlocked])
  useEffect(() => {
    if (!state.macUnlock || workspace || pairingTried || state.lockReason === 'manual') return
    pairingTried = true
    void withMac()
  }, [workspace, state.lockReason, state.macUnlock, withMac])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!password || busy) return
    setBusy(true)
    setWrong(false)
    setError('')
    const entered = password
    setPassword('')
    try {
      const result = await ask({ type: 'unlock', password: entered, ...(workspace ? { workspace: workspace.slug } : {}) })
      const failures = result.problems.map(({ workspace: slug, code }) => `${names[slug] ?? slug}: ${problem(code, ctx)}`)
      const partial = result.wrong.length && result.unlocked.length
        ? t('notOpened', { workspaces: result.wrong.map((slug) => names[slug] ?? slug).join(', ') }) : ''
      if (result.unlocked.length) {
        onUnlocked([partial, ...failures].filter(Boolean).join(' '))
        return
      }
      setError(failures.join(' '))
      setWrong(result.wrong.length > 0)
    } catch (e) {
      setError(problem(codeOf(e), ctx))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Header title={t('vault')} subtitle={t(returnToField && state.workspaces.some((w) => w.status === 'unlocked') ? 'unlockOthers' : 'locked')} onBack={onBack} t={t}>
        {onSettings && <IconButton icon="settings" label={t('settings')} onClick={onSettings} />}
      </Header>
      {!workspace && <Reconnect ctx={ctx} workspaces={state.workspaces.filter((w) => w.status === 'needs_connect')} onConnected={reload} />}
      <section className="card">
        {returnToField && <p className="muted">{t('inlineUnlockPurpose')}</p>}
        {state.lockReason === 'idle' && <Banner tone="info">{t('lockedIdleAfter', { time })}</Banner>}
        {state.lockReason === 'screen' && <Banner tone="info">{t('lockedScreen')}</Banner>}
        {state.lockReason === 'app' && <Banner tone="info">{t('lockedApp')}</Banner>}
        {state.macUnlock && (
          <button type="button" className="button button-small" disabled={waitingForMac || busy} onClick={() => void withMac(true)}>
            {t('unlockWithMac')}
          </button>
        )}
        {waitingForMac && <Banner tone="info">{t('pairedWaiting')}</Banner>}
        {paired === 'needs_unlock' && <Banner tone="info">{t('pairedNeedsUnlock')}</Banner>}
        {paired === 'denied' && <Banner tone="info">{t('pairedDenied')}</Banner>}
        {paired === 'unrecognized' && <Banner tone="info">{t('pairedUnrecognized')}</Banner>}
        {paired === 'unavailable' && <Banner tone="info">{t('pairedUnavailable')}</Banner>}
        {paired === 'cancelled' && <Banner tone="info">{t('pairedCancelled')}</Banner>}
        {paired === 'expired' && <Banner tone="info">{t('pairedExpired')}</Banner>}
        {paired === 'profile_unavailable' && <Banner tone="info">{t('pairedProfileUnavailable')}</Banner>}
        {paired === 'verification_failed' && <Banner tone="info">{t('pairedVerificationFailed')}</Banner>}
        {paired === 'interrupted' && <Banner tone="info">{t('pairedInterrupted')}</Banner>}
        {paired === 'no_match' && <Banner tone="info">{t('pairedNoMatch')}</Banner>}
        {error && <Banner tone="danger">{error}</Banner>}
        <h2>{workspace ? t('unlockWorkspace', { workspace: workspace.name }) : t('unlockVault')}</h2>
        <form onSubmit={(e) => void submit(e)} className="stack">
          <label className="field">
            <span>{t('masterPassword')}</span>
            <input
              type="password"
              name="master-password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => {
                setWrong(false)
                setPassword(e.target.value)
              }}
              aria-invalid={wrong}
            />
            {wrong && <span className="field-error">{t('wrongPassword')}</span>}
          </label>
          <button type="submit" className="button button-primary" disabled={busy || !password}>
            {t('unlock')}
          </button>
        </form>
        <p className="muted small">{t('unlockHint', { time })}</p>
      </section>
    </>
  )
}

function Row({ entry, ctx, onOpen, onFill, onCopy, onError }: {
  entry: Entry; ctx: Ctx; onOpen: () => void; onFill: () => void; onCopy: (field: string) => void; onError: (error: unknown) => void
}) {
  const { t } = ctx
  const title = entry.title || t('untitled')
  const type = typeName(categoryOf(entry), t)
  const fillAction = entry.suggested && entry.canFill ? 'fill' : entry.canOpenAndFill ? 'openAndFill' : null
  const titleId = useId()
  const pickerId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [choices, setChoices] = useState<CopyField[] | null>(null)
  const request = useRef(0)
  function closePicker(restoreFocus: boolean) {
    request.current++
    setOpen(false)
    if (restoreFocus) trigger.current?.focus()
  }
  function togglePicker() {
    if (open) { closePicker(false); return }
    const revision = ++request.current
    setChoices(null)
    setOpen(true)
    void ask({ type: 'copyFields', id: entry.id }).then((fields) => {
      if (revision === request.current) setChoices(fields)
    }, (error: unknown) => {
      if (revision !== request.current) return
      closePicker(false)
      onError(error)
    })
  }
  const label = (field: CopyField) => field.key === 'username' ? t('copyUsername')
    : field.key === 'password' ? t('copyPassword')
      : field.key === 'totp' ? t('copyCode') : field.key === 'notes' ? t('copyNotes') : field.label || t('copy')
  return (
    <li onKeyDown={(event) => {
      if (open && event.key === 'Escape') { event.preventDefault(); closePicker(true) }
    }}>
      <div className="item-row-line">
        <button type="button" className="row item-row" data-result onClick={onOpen}>
          <span className="item-avatar" aria-hidden="true">{monogram(entry.title, ctx.language)}</span>
          <span className="item-row-details">
            <span id={titleId} className="row-title">{title}</span>
            {entry.subtitle && <span className="row-subtitle muted">{entry.subtitle}</span>}
            <span className="row-subtitle muted">{type} · {entry.vaultName}</span>
          </span>
          {entry.favorite && (
            <svg className="item-favorite" role="img" aria-label={ctx.t('favorite')} width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="m12 2 3.1 6.3 7 .9-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-.9z" />
            </svg>
          )}
        </button>
        {(fillAction || entry.copyable) && (
          <div className="item-row-actions">
            {fillAction && <IconButton icon="fill" label={t(fillAction)} describedBy={titleId} onClick={onFill} />}
            {entry.copyable && <IconButton icon="copy" label={t('copy')} describedBy={titleId} expanded={open} controls={pickerId} buttonRef={trigger} onClick={togglePicker} />}
          </div>
        )}
      </div>
      {entry.copyable && (
        <div id={pickerId} hidden={!open}>
          {open && (
            <div className="item-copy-fields" role="group" aria-label={t('copy')}>
              {choices === null ? <p className="small muted">{t('loading')}</p>
                : choices.length === 0 ? <p className="small muted">{t('noCopyFields')}</p>
                  : choices.map((field) => (
                    <button key={field.key} type="button" className="button button-small" onClick={() => {
                      closePicker(true)
                      onCopy(field.key)
                    }}>{label(field)}</button>
                  ))}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

const ROWS_PER_PAGE = 50

function Home({ ctx, notice, query, onQuery, onOpen, onNew, onVerify, onSettings, onLock, onUnlock, reload }: {
  ctx: Ctx; notice: string; query: string; onQuery: (query: string) => void; onOpen: (id: string) => void
  onNew: () => void; onVerify: (b: Verifiable) => void; onSettings: () => void; onLock: () => void
  onUnlock: (workspace: string) => void; reload: () => void
}) {
  const { t, language } = ctx
  const [siteLimit, setSiteLimit] = useState(ROWS_PER_PAGE)
  const [itemsLimit, setItemsLimit] = useState(ROWS_PER_PAGE)
  useEffect(() => { setItemsLimit(ROWS_PER_PAGE) }, [query])
  const [data, setData] = useState<Responses['list'] | null>(null)
  const [error, setError] = useState('')
  const [fillNotice, setFillNotice] = useState('')
  function actionFailed(e: unknown) {
    if (codeOf(e) === 'locked') onLock()
    else setError(problem(codeOf(e), ctx))
  }
  const copy = useCopyToast(ctx, actionFailed)
  async function fill(id: string, type: 'fill' | 'openAndFill') {
    setFillNotice('')
    try {
      const result = await ask({ type, id })
      if (result.filled) window.close()
      else setFillNotice(t(type === 'openAndFill' ? 'openFillNothing' : 'fillNothing'))
    } catch (error) {
      actionFailed(error)
    }
  }
  const row = (entry: Entry) => (
    <Row key={entry.id} entry={entry} ctx={ctx} onOpen={() => onOpen(entry.id)}
      onFill={() => void fill(entry.id, entry.suggested && entry.canFill ? 'fill' : 'openAndFill')} onCopy={(field) => void copy.copy(entry.id, field)} onError={actionFailed} />
  )
  const searchInput = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const [searchResult, setSearchResult] = useState<{ query: string; ids: string[]; error?: string } | null>(null)
  useEffect(() => {
    ask({ type: 'list' }).then(setData, (e: unknown) => {
      if (codeOf(e) === 'locked') onLock()
      else setError(problem(codeOf(e), ctx))
    })
  }, [])
  const q = query.trim()
  useEffect(() => {
    if (!data || !q) return
    let cancelled = false
    const timer = setTimeout(() => {
      ask({ type: 'search', query: q }).then(
        (ids) => { if (!cancelled) setSearchResult({ query: q, ids }) },
        (e: unknown) => {
          if (cancelled) return
          if (codeOf(e) === 'locked') onLock()
          else setSearchResult({ query: q, ids: [], error: problem(codeOf(e), ctx) })
        },
      )
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [q, data, ctx, onLock])
  const offlineListing = data?.problems.some(({ code }) => code === 'offline')
    || data?.blocked.some((vault) => vault.kind === 'error' && vault.code === 'offline')
  const sorted = [...(data?.entries ?? [])].sort((a, b) => a.title.localeCompare(b.title, language))
  const matchedIds = new Set(searchResult?.query === q ? searchResult.ids : [])
  const found = sorted.filter((entry) => q ? matchedIds.has(entry.id) : !entry.suggested)
  const searching = !!q && searchResult?.query !== q
  const searchError = q && searchResult?.query === q ? searchResult.error : undefined
  const suggested = q ? [] : sorted.filter((e) => e.suggested)
  function navigate(event: KeyboardEvent) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const input = searchInput.current
    if (!input || !results.current) return
    const fromInput = event.target === input
    const buttons = [...results.current.querySelectorAll<HTMLButtonElement>('button[data-result]')]
    const current = buttons.findIndex((button) => button === event.target)
    if ((!fromInput && current < 0) || !buttons.length) return
    if (fromInput && event.key === 'Enter') {
      event.preventDefault()
      buttons[0]?.click()
      return
    }
    const next = event.key === 'ArrowDown' ? buttons[current + 1]
      : event.key === 'ArrowUp' ? (fromInput ? buttons.at(-1) : buttons[current - 1] ?? input)
        : event.key === 'Escape' && !fromInput ? input : undefined
    if (!next) return
    event.preventDefault()
    next.focus()
  }
  return (
    <>
      <Header title={t('vault')} t={t}>
        <button type="button" className="button button-primary" onClick={onNew}>{t('newItem')}</button>
        <IconButton icon="settings" label={t('settings')} onClick={onSettings} />
        <IconButton icon="lock" label={t('lock')} onClick={onLock} />
      </Header>
      {notice && <Banner tone="info">{notice}</Banner>}
      {ctx.state.workspaces.filter((w) => w.status === 'locked').map((w) => (
        <Banner key={w.slug} tone="info">
          <button type="button" className="button button-small" onClick={() => onUnlock(w.slug)}>
            {t('unlockWorkspace', { workspace: w.name })}
          </button>
        </Banner>
      ))}
      <Reconnect ctx={ctx} workspaces={ctx.state.workspaces.filter((w) => w.status === 'needs_connect')} onConnected={reload} />
      {fillNotice && <Banner tone="info">{fillNotice}</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
      {searchError && <Banner tone="danger">{searchError}</Banner>}
      {data?.problems.map((p) => (
        <Banner key={p.workspace} tone="danger">
          {p.code.startsWith('needs_connect:') ? problem(p.code, ctx) : `${ctx.names[p.workspace] ?? p.workspace}: ${problem(p.code, ctx)}`}
        </Banner>
      ))}
      {offlineListing && !data?.problems.some(({ code }) => code === 'offline') && <Banner tone="danger">{t('offline')}</Banner>}
      <div className="search-dock">
        <input ref={searchInput} className="search" type="search" placeholder={t('searchAll')} aria-label={t('searchAll')}
          value={query} maxLength={MAX_SEARCH_QUERY} autoFocus onChange={(e) => onQuery(e.target.value)} onKeyDown={navigate} />
      </div>
      {!data && !error && <p className="muted">{t('loading')}</p>}
      {data && (
        <div className="search-results" ref={results} onKeyDown={navigate}>
          {suggested.length > 0 && (
            <section>
              <h2 className="section-title">{t('forSite', { site: data.site ?? '' })}</h2>
              <ul className="list">
                {suggested.slice(0, siteLimit).map(row)}
              </ul>
              {suggested.length > siteLimit && (
                <button type="button" className="button button-ghost" onClick={() => setSiteLimit(siteLimit + ROWS_PER_PAGE)}>{t('moreItems')}</button>
              )}
            </section>
          )}
          {(q || found.length > 0 || !suggested.length) && (
            <section>
              {!q && <h2 className="section-title">{t('allItems')}</h2>}
              {searching ? <p className="muted empty">{t('loading')}</p> : found.length ? (
                <>
                  <ul className="list">{found.slice(0, itemsLimit).map(row)}</ul>
                  {found.length > itemsLimit && (
                    <button type="button" className="button button-ghost" onClick={() => setItemsLimit(itemsLimit + ROWS_PER_PAGE)}>{t('moreItems')}</button>
                  )}
                </>
              ) : (
                !offlineListing && <p className="muted empty">{q ? t('noResults', { query }) : t('noItems')}</p>
              )}
            </section>
          )}
          {!q && data.blocked.length > 0 && (
            <ul className="list">
              {data.blocked.map((b) => {
                const owner = b.ownerName || t('someone')
                return (
                  <li key={`${b.workspace}/${b.vault}`}>
                    {b.kind === 'verify' ? (
                      <button type="button" className="row" onClick={() => onVerify(b)}>
                        <span className="row-title">{t('checkToOpen', { owner })}</span>
                      </button>
                    ) : (
                      <p className="row muted">{b.kind === 'changed' ? t('keyChangedFrom', { owner }) : t('vaultFailed', { owner })}</p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      <CopyToast notice={copy.notice} />
    </>
  )
}

function Line({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="line" role="group" aria-label={label}>
      <div className="line-text">
        <span className="muted small">{label}</span>
        <span className="line-value">{value}</span>
      </div>
      <div className="line-actions">{children}</div>
    </div>
  )
}

function Item({ ctx, id, onBack, onLock }: { ctx: Ctx; id: string; onBack: () => void; onLock: () => void }) {
  const { t } = ctx
  const [detail, setDetail] = useState<Detail | null>(null)
  const [, tickCode] = useState(0)
  const [revealed, setRevealed] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const failed = useCallback(
    (e: unknown) => {
      if (codeOf(e) === 'locked') onLock()
      else setError(problem(codeOf(e), ctx))
    },
    [onLock],
  )
  const back = useRef(onBack)
  back.current = onBack
  const load = useCallback(() => ask({ type: 'detail', id, reveal: revealed }).then((found) => (found ? setDetail(found) : back.current()), failed), [id, revealed, failed])
  useEffect(() => {
    void load()
  }, [load])
  const validUntil = detail?.totp?.validUntil
  useEffect(() => {
    if (validUntil === undefined) return
    return watchCode(validUntil, (expired) => {
      tickCode((n) => n + 1)
      if (expired) void load()
    })
  }, [validUntil, load])
  const remaining = validUntil === undefined ? 0 : secondsRemaining(validUntil)
  const copy = useCopyToast(ctx, failed)
  const toggle = (key: string) => setRevealed((r) => (r.includes(key) ? r.filter((k) => k !== key) : [...r, key]))
  async function fill() {
    copy.clear()
    setNotice('')
    try {
      const type = detail?.fillAction
      if (!type) return
      const { filled } = await ask({ type, id })
      if (filled) window.close()
      setNotice(t(filled ? 'filled' : type === 'openAndFill' ? 'openFillNothing' : 'fillNothing'))
    } catch (e) {
      failed(e)
    }
  }
  if (!detail) {
    return (
      <>
        <Header title={t('vault')} onBack={onBack} t={t} />
        {error ? <Banner tone="danger">{error}</Banner> : <p className="muted">{t('loading')}</p>}
      </>
    )
  }
  const copyButton = (field: string, label: string = t('copy')) => (
    <IconButton icon="copy" label={label} onClick={() => void copy.copy(id, field)} />
  )
  return (
    <>
      <Header title={detail.title || t('untitled')} avatar={monogram(detail.title || t('untitled'), ctx.language)} subtitle={t('inVault', { vault: detail.vaultName, workspace: detail.workspaceName })} onBack={onBack} wrapTitle t={t} />
      {detail.fillAction && (
        <div className="actions">
          <button type="button" className="button button-primary" onClick={() => void fill()}>
            {t(detail.fillAction)}
          </button>
        </div>
      )}
      {notice && <Banner tone="info">{notice}</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
      <section className="card lines">
        {detail.username && <Line label={t('username')} value={detail.username}>{copyButton('username', t('copyUsername'))}</Line>}
        {detail.fields.map((field) => {
          const shown = field.value !== null
          return (
            <Line key={field.key} label={field.key === 'password' ? t('password') : field.label} value={shown ? <span className="secret">{field.value}</span> : '••••••••'}>
              {field.concealed && (
                <IconButton icon={shown ? 'hide' : 'show'} label={shown ? t('hide') : t('show')} onClick={() => toggle(field.key)} />
              )}
              {copyButton(field.key, field.key === 'password' ? t('copyPassword') : undefined)}
            </Line>
          )
        })}
        {detail.totp && (
          <Line label={t('oneTimeCode')} value={<span className="secret">{remaining ? `${groupedCode(detail.totp.code)} · ${remainingText(remaining, ctx.language)}` : t('loading')}</span>}>
            {copyButton('totp', t('copyCode'))}
          </Line>
        )}
        {detail.websites.map((url, i) => {
          const href = website(url)?.href
          return (
            <Line key={`w${i}`} label={t('website')} value={href ? <a className="website-link" href={href} target="_blank" rel="noopener noreferrer">{url}</a> : url} />
          )
        })}
        {detail.notes && <Line label={t('notes')} value={<span className="notes">{detail.notes}</span>}>{copyButton('notes', t('copyNotes'))}</Line>}
      </section>
      <CopyToast notice={copy.notice} />
    </>
  )
}

function Verify({ ctx, blocked, onDone, onBack }: { ctx: Ctx; blocked: Verifiable; onDone: () => void; onBack: () => void }) {
  const { t } = ctx
  const [matches, setMatches] = useState(false)
  const [error, setError] = useState('')
  const owner = blocked.ownerName || t('someone')
  async function open() {
    try {
      await ask({ type: 'trust', workspace: blocked.workspace, vault: blocked.vault, owner: blocked.owner, fingerprint: blocked.fingerprint })
      onDone()
    } catch (e) {
      setError(problem(codeOf(e), ctx))
    }
  }
  return (
    <>
      <Header title={t('checkOwner', { owner })} onBack={onBack} wrapTitle t={t} />
      <section className="card stack">
        {error && <Banner tone="danger">{error}</Banner>}
        <p className="muted">{t('fingerprintAsk', { who: owner })}</p>
        <p className="fingerprint">{blocked.fingerprint.match(/.{1,4}/g)?.join(' ')}</p>
        <label className="check">
          <input type="checkbox" checked={matches} onChange={(e) => setMatches(e.target.checked)} />
          <span>{t('fingerprintMatches', { who: owner })}</span>
        </label>
        <div className="actions">
          <button type="button" className="button" onClick={onBack}>
            {t('notNow')}
          </button>
          <button type="button" className="button button-primary" disabled={!matches} onClick={() => void open()}>
            {t('openVault')}
          </button>
        </div>
      </section>
    </>
  )
}

function SettingsView({ ctx, onBack, reload, notify }: { ctx: Ctx; onBack: () => void; reload: () => void; notify: (text: string) => void }) {
  const { t, state, language } = ctx
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState('')
  async function change(values: Partial<SettingsValues>) {
    await ask({ type: 'settings', ...values }).then(reload, (e: unknown) => setError(problem(codeOf(e), ctx)))
  }
  async function allowSavePrompt(origin: string) {
    await ask({ type: 'allowSavePrompt', origin }).then(reload, (e: unknown) => setError(problem(codeOf(e), ctx)))
  }
  async function disconnect(workspace: WorkspaceState) {
    setConfirming(null)
    notify('')
    try {
      const { revoked } = await ask({ type: 'disconnect', workspace: workspace.slug })
      if (!revoked) notify(t('disconnectedHere', { workspace: workspace.name }))
      reload()
    } catch (e) {
      setError(problem(codeOf(e), ctx))
    }
  }
  async function connect() {
    setError('')
    await ask({ type: 'connect' }).then(reload, (e: unknown) => setError(problem(codeOf(e), ctx)))
  }
  const status = (w: WorkspaceState) => (w.status === 'unlocked' ? t('statusUnlocked') : w.status === 'locked' ? t('statusLocked') : t('statusConnect'))
  return (
    <>
      <Header title={t('settings')} onBack={onBack} t={t} />
      {error && <Banner tone="danger">{error}</Banner>}
      <section className="card stack">
        <label className="field">
          <span>{t('lockAfter')}</span>
          <select value={state.settings.idleMinutes} onChange={(e) => void change({ idleMinutes: Number(e.target.value) as SettingsValues['idleMinutes'] })}>
            {IDLE_CHOICES.map((n) => (
              <option key={n} value={n}>
                {duration(n * 60, language)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('clearClipboard')}</span>
          <select value={state.settings.clipboardSeconds} onChange={(e) => void change({ clipboardSeconds: Number(e.target.value) as SettingsValues['clipboardSeconds'] })}>
            {CLIPBOARD_CHOICES.map((n) => (
              <option key={n} value={n}>
                {n ? duration(n, language) : t('never')}
              </option>
            ))}
          </select>
        </label>
      </section>
      {state.suppressedSaveOrigins.length > 0 && (
        <section className="card stack">
          <h2>{t('suppressedSavePrompts')}</h2>
          <ul className="list">
            {state.suppressedSaveOrigins.map((origin) => (
              <li key={origin} className="line">
                <span className="line-text line-value">{origin}</span>
                <button type="button" className="button button-small" aria-label={t('allowSavePromptFor', { site: origin })}
                  onClick={() => void allowSavePrompt(origin)}>{t('allowSavePrompt')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card stack">
        <h2>{t('connectedWorkspaces')}</h2>
        <ul className="list">
          {state.workspaces.map((w) => (
            <li key={w.slug} className="line">
              <div className="line-text">
                <span>{w.name}</span>
                <span className="muted small">{status(w)}</span>
              </div>
              <div className="line-actions">
                {w.status === 'needs_connect' && (
                  <button type="button" className="button button-small" onClick={() => void connect()}>
                    {t('connectAgain')}
                  </button>
                )}
                <button type="button" className="button button-small button-danger" onClick={() => setConfirming(w.slug)}>
                  {t('disconnect')}
                </button>
              </div>
              {confirming === w.slug && (
                <div className="confirm" role="alertdialog">
                  <p>{t('disconnectAsk', { workspace: w.name })}</p>
                  <div className="actions">
                    <button type="button" className="button" onClick={() => setConfirming(null)}>
                      {t('cancel')}
                    </button>
                    <button type="button" className="button button-danger" onClick={() => void disconnect(w)}>
                      {t('disconnect')}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        <button type="button" className="button" onClick={() => void connect()}>
          {t('connectAnother')}
        </button>
      </section>
    </>
  )
}

export function App() {
  const fieldUnlock = inlineUnlockId(window.location.hash) !== null
  useEffect(() => {
    if (!fieldUnlock) return
    const timeout = setTimeout(() => window.close(), INLINE_UNLOCK_MS)
    const cancel = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') window.close() }
    window.addEventListener('keydown', cancel)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('keydown', cancel)
    }
  }, [fieldUnlock])
  const returning = useRef(false)
  const returnToField = useCallback(() => {
    if (returning.current) return
    returning.current = true
    void ask({ type: 'resumeInlineUnlock' }).catch(() => undefined).finally(() => window.close())
  }, [])
  const [state, setState] = useState<State | null>(null)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<View>({ name: 'home' })
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [savedNotice, setSavedNotice] = useState<Notice>(null)
  useEffect(() => {
    if (!savedNotice) return
    const timer = setTimeout(() => setSavedNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [savedNotice])
  const latestRead = useRef(0)
  const reload = useCallback(() => {
    // A read started before the Mac approval can finish after the session changed.
    const read = ++latestRead.current
    ask({ type: 'state' }).then(
      (next) => {
        if (read !== latestRead.current) return
        setFailed(false)
        setState(next)
      },
      () => { if (read === latestRead.current) setFailed(true) },
    )
  }, [])
  useEffect(reload, [reload])
  useEffect(() => {
    if (!fieldUnlock) return
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [fieldUnlock, reload])
  useEffect(() => {
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if ('unlocked' in changes || 'passkeyReceipt' in changes) reload()
    }
    const connected = (changes: Record<string, chrome.storage.StorageChange>) => {
      if ('workspaces' in changes) reload()
    }
    chrome.storage.session.onChanged.addListener(changed)
    chrome.storage.local.onChanged.addListener(connected)
    return () => {
      chrome.storage.session.onChanged.removeListener(changed)
      chrome.storage.local.onChanged.removeListener(connected)
    }
  }, [reload])
  useEffect(() => {
    if (state && !state.workspaces.some((workspace) => workspace.status === 'unlocked')) setQuery('')
  }, [state])
  const receiptExpiry = state?.passkeyReceipt?.expiresAt
  useEffect(() => {
    if (!receiptExpiry) return
    const timer = setTimeout(reload, Math.max(0, receiptExpiry - Date.now()))
    return () => clearTimeout(timer)
  }, [receiptExpiry, reload])
  const lock = useCallback(() => {
    setQuery('')
    setView({ name: 'home' })
    setNotice('')
    setSavedNotice(null)
    ask({ type: 'lock' }).then(reload, reload)
  }, [reload])
  if (!state) {
    const { t } = translator(chrome.i18n.getUILanguage())
    return <main className="popup">{failed ? <Banner tone="danger">{t('somethingWrong')}</Banner> : <p className="muted">{t('loading')}</p>}</main>
  }
  const { t, language } = translator(state.language)
  document.documentElement.lang = language
  const ctx: Ctx = { t, language, state, names: Object.fromEntries(state.workspaces.map((w) => [w.slug, w.name])) }
  const unlocked = state.workspaces.some((w) => w.status === 'unlocked')
  const lockable = state.workspaces.some((w) => w.status === 'locked')
  // An inline popup is never a full-vault popup, even if a storage event
  // reports unlock before the individual operation has answered.
  if (fieldUnlock) {
    return <main className="popup">{unlocked && !lockable
      ? <button type="button" className="button button-primary" onClick={returnToField}>{t('returnToField')}</button>
      : lockable
        ? <Unlock ctx={ctx} returnToField reload={reload} onUnlocked={returnToField} />
        : <p className="muted" role="status">{t('offerUnlockFailed')}</p>}
    </main>
  }
  const target = view.name === 'unlock' ? state.workspaces.find((w) => w.slug === view.workspace && w.status === 'locked') : undefined
  let body: ReactNode
  if (view.name === 'settings' && (state.workspaces.length || state.suppressedSaveOrigins.length)) {
    body = (
      <>
        {notice && <Banner tone="info">{notice}</Banner>}
        <SettingsView ctx={ctx} onBack={() => setView({ name: 'home' })} reload={reload} notify={setNotice} />
      </>
    )
  } else if (!state.workspaces.length) {
    body = (
      <>
        <Header title={t('vault')} t={t}>
          {state.suppressedSaveOrigins.length > 0 && (
            <IconButton icon="settings" label={t('settings')} onClick={() => setView({ name: 'settings' })} />
          )}
        </Header>
        {notice && <Banner tone="info">{notice}</Banner>}
        <Connect ctx={ctx} onConnected={reload} />
      </>
    )
  } else if (!unlocked && !lockable) {
    body = (
      <>
        <Header title={t('vault')} t={t}>
          <IconButton icon="settings" label={t('settings')} onClick={() => setView({ name: 'settings' })} />
        </Header>
        <Reconnect ctx={ctx} workspaces={state.workspaces} onConnected={reload} />
      </>
    )
  } else if (!unlocked || target) {
    body = (
      <Unlock
        key={target?.slug ?? 'all'}
        ctx={ctx}
        workspace={target}
        onBack={target ? () => setView({ name: 'home' }) : undefined}
        reload={reload}
        onSettings={() => setView({ name: 'settings' })}
        onUnlocked={(message) => {
          setNotice(message)
          setView({ name: 'home' })
          reload()
        }}
      />
    )
  } else if (view.name === 'new') {
    body = (
      <>
        <Header title={t('newItem')} onBack={() => setView({ name: 'home' })} t={t} />
        <NewItem t={t} onLock={lock} onDone={() => {
          setQuery('')
          setSavedNotice({ text: t('newItemSaved') })
          setView({ name: 'home' })
        }} />
      </>
    )
  } else if (view.name === 'item') {
    body = <Item ctx={ctx} id={view.id} onBack={() => setView({ name: 'home' })} onLock={lock} />
  } else if (view.name === 'verify') {
    body = <Verify ctx={ctx} blocked={view.blocked} onBack={() => setView({ name: 'home' })} onDone={() => setView({ name: 'home' })} />
  } else {
    body = (
      <Home
        key={JSON.stringify(state.workspaces.map(({ slug, status }) => [slug, status]))}
        ctx={ctx}
        notice={notice}
        query={query}
        onQuery={setQuery}
        onNew={() => setView({ name: 'new' })}
        onOpen={(id) => setView({ name: 'item', id })}
        onVerify={(blocked) => setView({ name: 'verify', blocked })}
        onUnlock={(workspace) => { setNotice(''); setView({ name: 'unlock', workspace }) }}
        reload={reload}
        onSettings={() => setView({ name: 'settings' })}
        onLock={lock}
      />
    )
  }
  const receipt = state.passkeyReceipt
  const destination = receipt && state.workspaces.find((w) => w.slug === receipt.workspace && w.status === 'unlocked')
  return (
    <main className="popup">
      {receipt && destination && <div role="status"><Banner tone="info">{t('passkeySavedTo', { vault: receipt.vaultName, workspace: destination.name })}</Banner></div>}
      {body}
      <CopyToast notice={unlocked ? savedNotice : null} />
    </main>
  )
}
