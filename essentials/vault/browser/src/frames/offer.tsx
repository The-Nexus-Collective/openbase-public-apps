import { StrictMode, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ask, Guarded, token, useView } from './shared'

function Offer() {
  const load = useCallback(() => ask({ type: 'offerView', token }), [])
  const { view, failed, t } = useView(load)
  const [destination, setDestination] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const dismiss = () => void ask({ type: 'offerDismiss', token }).catch(() => undefined)
  if (failed || !view) return null
  if (view.state === 'gone') {
    dismiss()
    return null
  }
  async function save(chosen: string | null) {
    setBusy(true)
    setError(false)
    try {
      await ask({ type: 'offerSave', token, destination: chosen })
    } catch {
      setError(true)
      setBusy(false)
    }
  }
  const who = t('userOnSite', { username: view.username || t('noUsername'), site: view.site })
  const notNow = (
    <button type="button" className="button button-ghost" onClick={dismiss}>
      {t('notNow')}
    </button>
  )
  if (view.state === 'locked') {
    return (
      <Guarded>
        <h1>{t('offerSaveTitle')}</h1>
        <p className="muted">{t('offerLocked', { site: view.site })}</p>
        <div className="actions">
          <button type="button" className="button button-primary" onClick={() => void ask({ type: 'openPopup' })}>
            {t('unlockVault')}
          </button>
          {notNow}
        </div>
      </Guarded>
    )
  }
  if (view.state === 'update') {
    return (
      <Guarded>
        <h1>{t('offerUpdateTitle')}</h1>
        <p className="muted">{who}</p>
        <p className="small muted">{t('offerUpdateText', { title: view.title })}</p>
        {error && <p className="field-error">{t('offerFailed')}</p>}
        <div className="actions">
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void save(null)}>
            {t('offerUpdate')}
          </button>
          {notNow}
        </div>
      </Guarded>
    )
  }
  const chosen = destination ?? view.destinations[0]?.id ?? null
  return (
    <Guarded>
      <h1>{t('offerSaveTitle')}</h1>
      <p className="muted">{who}</p>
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
      {error && <p className="field-error">{t('offerFailed')}</p>}
      <div className="actions">
        {chosen && (
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void save(chosen)}>
            {t('offerSave')}
          </button>
        )}
        {notNow}
      </div>
    </Guarded>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Offer />
  </StrictMode>,
)
