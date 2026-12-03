import { StrictMode, useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { monogram } from '../../../src/monogram'
import { languageOf } from '../../../src/strings'
import { MAX_SEARCH_QUERY } from '../config'
import type { FrameRequest } from '../messages'
import { ask, Guarded, token, useView } from './shared'

function Menu() {
  const load = useCallback(() => ask({ type: 'menuView', token }), [])
  const { view, failed, t, reload } = useView(load)
  const [query, setQuery] = useState('')
  const [toolbarHelp, setToolbarHelp] = useState(false)
  useEffect(() => {
    if (view?.state === 'locked') setQuery('')
  }, [view?.state])
  const pick = (choice: Extract<FrameRequest, { type: 'menuPick' }>['choice']) => void ask({ type: 'menuPick', token, choice }).catch(() => undefined)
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
  if (failed || !view) return null
  if (view.state === 'offline') {
    return (
      <Guarded focusFirstButton onKeyDown={navigate}>
        <p className="muted" role="status">{t('offline')}</p>
        <button type="button" className="button button-primary" onClick={reload}>{t('retry')}</button>
      </Guarded>
    )
  }
  if (view.state === 'locked') {
    return (
      <Guarded focusFirstButton onKeyDown={navigate}>
        <p className="muted">{t('menuLocked')}</p>
        <button type="button" className="button button-primary" onClick={() => void ask({ type: 'openPopup' })}>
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
      <Guarded focusFirstButton onKeyDown={navigate}>
        {view.generated && (
          <button type="button" className="row" data-choice onClick={() => pick({ kind: 'generated' })}>
            <span className="row-title">{t('useGenerated')}</span>
            <span className="row-subtitle generated">{view.generated}</span>
          </button>
        )}
        <p className="small muted">{t('generatedHint', { site: view.site })}</p>
        {footer}
      </Guarded>
    )
  }
  // Filter only the choices already authorized for this site and form.
  const term = query.trim().toLowerCase()
  const matches = (...terms: string[]) => !term || terms.some((text) => text.toLowerCase().includes(term))
  const passkeys = view.passkeys.filter((item) => matches(item.title, item.userName, item.vaultName))
  const entries = view.entries.filter((item) => matches(item.title, item.username))
  return (
    <Guarded focusFirstButton onKeyDown={navigate}>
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
      {footer}
    </Guarded>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Menu />
  </StrictMode>,
)
