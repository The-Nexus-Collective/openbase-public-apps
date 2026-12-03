import { StrictMode, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ActionError, ask, Guarded, token, useView } from './shared'

function Offer() {
  const load = useCallback(() => ask({ type: 'offerView', token }), [])
  const { view, failed, t, reload, title: frameTitle } = useView(load, 'offer.html')
  const [destination, setDestination] = useState<string | null>(null)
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
      const edits = view?.state === 'save' && (title !== null || username !== null) ? { title: title ?? view.title, username: username ?? view.username } : undefined
      await ask({ type: 'offerSave', token, destination: chosen, ...(edits ? { edits } : {}), ...(loginId ? { login: loginId } : {}) })
    } catch (error) {
      if (error instanceof Error && error.message === 'offline') {
        setSaveOffline(true)
      } else if (error instanceof Error && error.message === 'offer_username_exists') {
        setDuplicate(true)
      } else if (error instanceof Error && error.message === 'offer_destination_changed') {
        setLogin('')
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
  const shownUsername = view.state === 'save' ? username ?? view.username : view.username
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
  if (view.state === 'update') {
    const selected = view.candidates.length === 1 ? view.candidates[0] : view.candidates.find((candidate) => candidate.id === login)
    return (
      <Guarded title={frameTitle}>
        <h1>{t('offerUpdateTitle')}</h1>
        <p className="muted">{t('userOnSite', { username: selected?.username || shownUsername || t('noUsername'), site: view.site })}</p>
        {view.candidates.length > 1 && (
          <label className="field">
            <span>{t('offerChooseLogin')}</span>
            <select value={selected?.id ?? ''} disabled={busy} onChange={(e) => setLogin(e.target.value)}>
              <option value="" disabled>{t('offerChooseLogin')}</option>
              {view.candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>{[candidate.title, candidate.username, candidate.vaultName].filter(Boolean).join(' · ')}</option>
              ))}
            </select>
          </label>
        )}
        {selected && <p className="small muted">{t('offerUpdateText', { title: selected.title })}</p>}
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
  const chosen = destination ?? view.destinations[0]?.id ?? null
  return (
    <Guarded title={frameTitle}>
      <h1>{t('offerSaveTitle')}</h1>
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
        view.destinations.length > 1 && (
          <label className="field">
            <span>{t('offerSaveIn')}</span>
            <select value={chosen ?? ''} onChange={(e) => setDestination(e.target.value)}>
              {view.destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {t('inVault', { vault: d.name, workspace: d.workspaceName })}
                </option>
              ))}
            </select>
          </label>
        )
      )}
      {duplicate && <ActionError>{t('offerDuplicateUsername')}</ActionError>}
      {error && <ActionError>{t('offerFailed')}</ActionError>}
      <div className="actions">
        {neverButton}
        {notNow}
        {chosen && (
          <button type="button" className="button button-primary" disabled={busy || duplicate} onClick={() => void save(chosen)}>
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
