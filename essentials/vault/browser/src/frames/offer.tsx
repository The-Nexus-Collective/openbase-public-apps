import { StrictMode, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { PasswordUpdateTarget } from '../keyring'
import { ActionError, ask, Guarded, token, useView } from './shared'

function Offer() {
  const load = useCallback(() => ask({ type: 'offerView', token }), [])
  const { view, failed, t, reload, title: frameTitle } = useView(load, 'offer.html')
  const [destination, setDestination] = useState<string | null>(null)
  const [mode, setMode] = useState<'new' | 'update' | null>(null)
  const [login, setLogin] = useState('')
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState<string | null>(null)
  const [username, setUsername] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [saveOffline, setSaveOffline] = useState(false)
  const [duplicate, setDuplicate] = useState(false)
  const [unlockFailed, setUnlockFailed] = useState(false)
  const dismiss = () => void ask({ type: 'offerDismiss', token }).catch(() => undefined)
  if (failed) return <Guarded title={frameTitle}><ActionError>{t('somethingWrong')}</ActionError><button type="button" className="button" onClick={reload}>{t('retry')}</button></Guarded>
  if (!view) return null
  if (view.state === 'gone') {
    dismiss()
    return null
  }
  async function save(chosen: string | null, loginId?: string) {
    setBusy(true)
    setError(false)
    setDuplicate(false)
    try {
      const edits = !loginId && view && (view.state === 'save' || view.state === 'update') && (title !== null || username !== null) ? { title: title ?? view.title, username: username ?? view.username } : undefined
      const newItem = !loginId && view?.state === 'update' && mode === 'new'
      await ask({ type: 'offerSave', token, destination: chosen, ...(edits ? { edits } : {}), ...(loginId ? { login: loginId } : {}), ...(newItem ? { newItem: true as const } : {}) })
    } catch (error) {
      if (error instanceof Error && error.message === 'offline') {
        setSaveOffline(true)
      } else if (error instanceof Error && error.message === 'offer_username_exists') {
        setDuplicate(true)
      } else if (error instanceof Error && error.message === 'offer_destination_changed') {
        setLogin('')
        setMode(null)
        setDestination(null)
        reload()
      } else {
        setError(true)
      }
      setBusy(false)
    }
  }
  async function openUnlock() {
    setUnlockFailed(false)
    try {
      setUnlockFailed(!(await ask({ type: 'openPopup' })).opened)
    } catch {
      setUnlockFailed(true)
    }
  }
  async function never() {
    setBusy(true)
    setError(false)
    try {
      await ask({ type: 'offerNever', token })
    } catch {
      setError(true)
      setBusy(false)
    }
  }
  const shownUsername = username ?? view.username
  const who = t('userOnSite', { username: shownUsername || t('noUsername'), site: view.site })
  const notNow = (
    <button type="button" className="button button-ghost" onClick={dismiss}>
      {t('notNow')}
    </button>
  )
  const neverButton = (
    <button type="button" className="button button-ghost" disabled={busy} onClick={() => void never()}>
      {t('offerNever')}
    </button>
  )
  if (view.state === 'offline' || saveOffline) {
    return (
      <Guarded title={frameTitle}>
        <p className="muted" role="status">{t('offline')}</p>
        <div className="actions">
          {notNow}
          <button type="button" className="button button-primary" onClick={() => { setSaveOffline(false); reload() }}>{t('retry')}</button>
        </div>
      </Guarded>
    )
  }
  if (view.state === 'locked') {
    return (
      <Guarded title={frameTitle}>
        <h1>{t('offerSaveTitle')}</h1>
        <p className="muted">{t('offerLocked', { site: view.site })}</p>
        {unlockFailed && <ActionError>{t('offerUnlockFailed')}</ActionError>}
        {error && <ActionError>{t('offerFailed')}</ActionError>}
        <div className="actions">
          {neverButton}
          {notNow}
          <button type="button" className="button button-primary" onClick={() => void openUnlock()}>
            {t('unlockVault')}
          </button>
        </div>
      </Guarded>
    )
  }
  const creating = view.state === 'save' || mode === 'new'
  const selected = view.state === 'update' ? view.candidates.find((candidate) => candidate.id === login) : undefined
  const destinationGroup = (candidates: PasswordUpdateTarget[]) => {
    const groups = new Map<string, PasswordUpdateTarget[]>()
    for (const candidate of candidates) {
      const group = groups.get(candidate.vaultId)
      if (group) group.push(candidate)
      else groups.set(candidate.vaultId, [candidate])
    }
    return [...groups.values()]
  }
  const modes = view.state === 'update' && (
    <fieldset className="offer-modes" aria-label={t('offerSaveTitle')}>
      <label><input type="radio" name="offer-mode" checked={creating} disabled={busy}
        onChange={() => { setMode('new'); setError(false) }} />{t('offerNewItem')}</label>
      <label><input type="radio" name="offer-mode" checked={!creating} disabled={busy}
        onChange={() => { setMode('update'); setError(false) }} />{t('offerUpdateExisting')}</label>
    </fieldset>
  )
  if (!creating && view.state === 'update') {
    return (
      <Guarded title={frameTitle}>
        <h1>{t('offerUpdateTitle')}</h1>
        {modes}
        <p className="muted">{t('userOnSite', { username: selected?.username || view.username || t('noUsername'), site: view.site })}</p>
        <fieldset className="offer-targets">
          <legend>{t('offerChooseLogin')}</legend>
          {destinationGroup(view.candidates).map((group) => {
            const head = group[0]!
            return (
              <fieldset key={head.vaultId} className="offer-target-group">
                <legend>
                  <span aria-hidden="true">▦</span> {head.workspaceName}
                  {' · '}<span aria-hidden="true">▣</span> {head.vaultName}
                </legend>
                {group.map((candidate) => (
                  <label key={candidate.id} className="offer-target" data-selected={candidate.id === selected?.id}>
                    <input type="radio" name="offer-update" value={candidate.id} checked={candidate.id === selected?.id}
                      disabled={busy} onChange={() => { setLogin(candidate.id); setError(false) }} />
                    <span className="offer-site-icon" aria-hidden="true">{Array.from(candidate.site.replace(/^www\./, ''))[0]?.toUpperCase() ?? '·'}</span>
                    <span><strong>{candidate.title || t('untitled')}</strong><span className="small muted">{candidate.username || t('noUsername')}</span></span>
                  </label>
                ))}
              </fieldset>
            )
          })}
        </fieldset>
        {selected && <p className="small muted">{t('offerUpdateText', { title: selected.title || t('untitled') })}</p>}
        {error && <ActionError>{t('offerFailed')}</ActionError>}
        <div className="actions">
          {neverButton}
          {notNow}
          <button type="button" className="button button-primary" disabled={busy || !selected} onClick={() => { if (selected) void save(null, selected.id) }}>
            {t('offerUpdate')}
          </button>
        </div>
      </Guarded>
    )
  }
  const selectedDestination = view.destinations.find((d) => d.id === destination)
    ?? (destination === null && view.destinations.length === 1 ? view.destinations[0] : undefined)
  const chosen = selectedDestination?.id ?? ''
  return (
    <Guarded title={frameTitle}>
      <h1>{t('offerSaveTitle')}</h1>
      {modes}
      <p className="muted">{who}</p>
      {view.destinations.length > 0 && (
        <div>
          <button type="button" className="button button-small button-ghost" aria-expanded={editing}
            aria-controls="offer-login-fields" disabled={busy} onClick={() => setEditing(!editing)}>{t('edit')}</button>
          <div id="offer-login-fields" className="offer-login-fields" hidden={!editing}>
            {editing && (
              <>
                <label className="field">{t('title')}
                  <input value={title ?? view.title} onChange={(e) => setTitle(e.target.value)} maxLength={256} autoComplete="off" disabled={busy} />
                </label>
                <label className="field">{t('username')}
                  <input value={username ?? view.username} onChange={(e) => { setUsername(e.target.value); setDuplicate(false) }} maxLength={1024} autoComplete="off" spellCheck={false} disabled={busy} />
                </label>
              </>
            )}
          </div>
        </div>
      )}
      {view.destinations.length === 0 ? (
        <p className="small muted">{t('offerNoVault')}</p>
      ) : (
          <label className="field">
            <span>{t('offerSaveIn')}</span>
            <select value={chosen} disabled={busy} onChange={(e) => { setDestination(e.target.value); setError(false) }}>
              {!chosen && <option value="" disabled>{t('offerChooseVault')}</option>}
              {view.destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {t('inVault', { vault: d.name, workspace: d.workspaceName })}
                </option>
              ))}
            </select>
            {selectedDestination && <span className="offer-destination-label small muted" aria-hidden="true">
              {t('inVault', { vault: selectedDestination.name, workspace: selectedDestination.workspaceName })}
            </span>}
          </label>
      )}
      {duplicate && <ActionError>{t('offerDuplicateUsername')}</ActionError>}
      {error && <ActionError>{t('offerFailed')}</ActionError>}
      <div className="actions">
        {neverButton}
        {notNow}
        {view.destinations.length > 0 && (
          <button type="button" className="button button-primary" disabled={busy || duplicate || !chosen} onClick={() => void save(chosen)}>
            {t('offerSave')}
          </button>
        )}
      </div>
    </Guarded>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Offer />
  </StrictMode>,
)
