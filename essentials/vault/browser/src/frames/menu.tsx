import { StrictMode, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import type { FrameRequest } from '../messages'
import { ask, Guarded, token, useView } from './shared'

function Menu() {
  const load = useCallback(() => ask({ type: 'menuView', token }), [])
  const { view, failed, t } = useView(load)
  const pick = (choice: Extract<FrameRequest, { type: 'menuPick' }>['choice']) => void ask({ type: 'menuPick', token, choice }).catch(() => undefined)
  if (failed || !view) return null
  if (view.state === 'locked') {
    return (
      <Guarded>
        <p className="muted">{t('menuLocked')}</p>
        <button type="button" className="button button-primary" onClick={() => void ask({ type: 'openPopup' })}>
          {t('unlockVault')}
        </button>
      </Guarded>
    )
  }
  if (view.field === 'new') {
    return (
      <Guarded>
        {view.generated && (
          <button type="button" className="row" onClick={() => pick({ kind: 'generated' })}>
            <span className="row-title">{t('useGenerated')}</span>
            <span className="row-subtitle generated">{view.generated}</span>
          </button>
        )}
        <p className="small muted">{t('generatedHint', { site: view.site })}</p>
      </Guarded>
    )
  }
  return (
    <Guarded>
      {view.passkeys.length > 0 && (
        <>
          <p className="section-title">{t('menuPasskeys')}</p>
          <div className="list">
            {view.passkeys.map((p) => (
              <button key={p.id} type="button" className="row" onClick={() => pick({ kind: 'passkey', id: p.id })}>
                <span className="row-title">{p.userName || t('noUsername')}</span>
                <span className="row-subtitle">{`${p.title || t('untitled')} · ${p.vaultName}`}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <p className="section-title">{t('forSite', { site: view.site })}</p>
      {view.entries.length === 0 && <p className="muted">{t('menuNothing', { site: view.site })}</p>}
      <div className="list">
        {view.entries.map((entry) => (
          <button key={entry.id} type="button" className="row" onClick={() => pick({ kind: view.field === 'code' ? 'code' : 'login', id: entry.id })}>
            <span className="row-title">{entry.title || t('untitled')}</span>
            <span className="row-subtitle">{view.field === 'code' ? t('oneTimeCode') : entry.username || t('noUsername')}</span>
          </button>
        ))}
      </div>
    </Guarded>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Menu />
  </StrictMode>,
)
