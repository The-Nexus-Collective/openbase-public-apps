import { StrictMode, useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { monogram } from '../../../src/monogram'
import { languageOf } from '../../../src/strings'
import { MAX_SEARCH_QUERY } from '../config'
import type { MacFailure } from '../inline'
import type { FrameRequest } from '../messages'
import { ActionError, ask, Guarded, token, useView } from './shared'

const recovery = {
  denied: 'pairedDenied', unrecognized: 'pairedUnrecognized', cancelled: 'pairedCancelled',
  expired: 'pairedExpired', no_match: 'pairedNoMatch', unavailable: 'pairedUnavailable',
  needs_unlock: 'pairedNeedsUnlock', profile_unavailable: 'pairedProfileUnavailable',
  verification_failed: 'pairedVerificationFailed', interrupted: 'pairedInterrupted',
} as const satisfies Record<MacFailure, string>

function Menu() {
  const load = useCallback(() => ask({ type: 'menuView', token }), [])
  const { view, failed, t, reload, language, title: frameTitle } = useView(load, 'menu.html')
  const [query, setQuery] = useState('')
  const [toolbarHelp, setToolbarHelp] = useState(false)
  useEffect(() => {
    if (view?.state === 'locked') setQuery('')
  }, [view?.state])
  const [actionError, setActionError] = useState(false)
  const pick = (choice: Extract<FrameRequest, { type: 'menuPick' }>['choice']) => {
    setActionError(false)
    void ask({ type: 'menuPick', token, choice }).then((result) => setActionError(!result.filled), () => setActionError(true))
  }
  const alert = actionError && <ActionError>{t('fillNothing')}</ActionError>
  function navigate(event: KeyboardEvent<HTMLDivElement>): void {
    if (!event.isTrusted || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      void ask({ type: 'menuDismiss', token }).catch(() => undefined)
      return
    }
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-choice]:not(:disabled)')]
    const fromSearch = event.target instanceof HTMLInputElement
    if (fromSearch && event.key === 'Enter' && options.length > 0) {
      event.preventDefault()
      options[0]?.click()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (options.length === 0) return
    event.preventDefault()
    const current = options.findIndex((option) => option === document.activeElement)
    const next = event.key === 'ArrowDown'
      ? (current + 1) % options.length
      : (current <= 0 ? options.length - 1 : current - 1)
    options[next]?.focus()
  }
  if (failed) return <Guarded title={frameTitle} role="region" focusFirstButton onKeyDown={navigate}><ActionError>{t('somethingWrong')}</ActionError><button type="button" className="button" onClick={reload}>{t('retry')}</button></Guarded>
  if (!view) return null
  if (view.state === 'offline') {
    return (
      <Guarded title={frameTitle} role="region" focusFirstButton onKeyDown={navigate}>
        <p className="muted" role="status">{t('offline')}</p>
        <button type="button" className="button button-primary" onClick={reload}>{t('retry')}</button>
      </Guarded>
    )
  }
  if (view.state === 'locked') {
    return (
      <Guarded title={frameTitle} role="region" focusFirstButton onKeyDown={navigate}>
        <p className="muted">{t(view.failure ? recovery[view.failure] : 'menuLocked')}</p>
        {actionError && <ActionError>{t('offerUnlockFailed')}</ActionError>}
        <button type="button" className="button button-primary" onClick={() => void ask({ type: 'menuUnlock', token }).then((result) => setActionError(!result.opened), () => setActionError(true))}>
          {t('unlockVault')}
        </button>
      </Guarded>
    )
  }
  const footer = (
    <>
      <div className="actions">
        <button type="button" className="button button-ghost" aria-expanded={toolbarHelp} aria-controls="toolbar-help"
          onClick={() => setToolbarHelp(!toolbarHelp)}>{t('menuOpenVault')}</button>
      </div>
      <p id="toolbar-help" className="small muted" role="status" hidden={!toolbarHelp}>{t('menuToolbarHelp')}</p>
    </>
  )
  if (view.field === 'new') {
    return (
      <Guarded title={frameTitle} role="region" focusFirstButton onKeyDown={navigate}>
        {view.generated && (
          <button type="button" className="row" data-choice onClick={() => pick({ kind: 'generated' })}>
            <span className="row-title">{t('useGenerated')}</span>
            <span className="row-subtitle generated">{view.generated}</span>
          </button>
        )}
        <p className="small muted">{t('generatedHint', { site: view.site })}</p>
        {alert}
        {footer}
      </Guarded>
    )
  }
  // Filter only the choices already authorized for this site and form.
  const term = query.trim().toLocaleLowerCase(language)
  const matches = (...terms: string[]) => !term || terms.some((text) => text.toLocaleLowerCase(language).includes(term))
  const order = new Intl.Collator(language).compare
  const passkeys = view.passkeys.filter((item) => matches(item.title, item.userName, item.vaultName))
    .sort((a, b) => order(a.userName, b.userName) || order(a.title, b.title))
  const entries = view.entries.filter((item) => matches(item.title, item.username))
    .sort((a, b) => order(a.title, b.title) || order(a.username, b.username))
  return (
    <Guarded title={frameTitle} role="region" focusFirstButton onKeyDown={navigate}>
      <input type="search" className="search" aria-label={t('menuSearch')} placeholder={t('menuSearch')}
        value={query} maxLength={MAX_SEARCH_QUERY} onChange={(event) => setQuery(event.target.value)} />
      {passkeys.length > 0 && (
        <>
          <p className="section-title">{t('menuPasskeys')}</p>
          <div className="list">
            {passkeys.map((p) => (
              <button key={p.id} type="button" className="row item-row" data-choice onClick={() => pick({ kind: 'passkey', id: p.id })}>
                <span className="item-avatar" aria-hidden="true">{monogram(p.title, languageOf(view.language))}</span>
                <span className="item-row-details">
                  <span className="row-title">{p.userName || t('noUsername')}</span>
                  <span className="row-subtitle muted">{`${p.title || t('untitled')} · ${p.vaultName}`}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <p className="section-title">{t('forSite', { site: view.site })}</p>
      {alert}
      {entries.length === 0 && (!term || !passkeys.length) && (
        <p className="muted menu-search-empty">{term ? t('noResults', { query: query.trim() }) : t('menuNothing', { site: view.site })}</p>
      )}
      <div className="list">
        {entries.map((entry) => (
          <button key={entry.id} type="button" className="row item-row" data-choice onClick={() => pick({ kind: view.field === 'code' ? 'code' : 'login', id: entry.id })}>
            <span className="item-avatar" aria-hidden="true">{monogram(entry.title, languageOf(view.language))}</span>
            <span className="item-row-details">
              <span className="row-title">{entry.title || t('untitled')}</span>
              <span className="row-subtitle muted">{view.field === 'code' ? t('oneTimeCode') : entry.username || t('noUsername')}</span>
            </span>
          </button>
        ))}
      </div>
      {view.moreLocked && (
        <button type="button" className="button" onClick={() => void ask({ type: 'menuUnlock', token })
          .then((result) => setActionError(!result.opened), () => setActionError(true))}>
          {t('unlockOthers')}
        </button>
      )}
      {footer}
    </Guarded>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Menu />
  </StrictMode>,
)
