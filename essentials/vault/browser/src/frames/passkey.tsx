import { StrictMode, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { FrameRequest } from '../messages'
import { ActionError, ask, Guarded, token, useView } from './shared'

type Target = { vault: string } | { login: string }

function Sheet() {
  const load = useCallback(() => ask({ type: 'passkeyView', token }), [])
  const { view, failed, t, reload, language, title: frameTitle } = useView(load, 'passkey.html')
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'failed' | 'destination' | null>(null)
  const [unlockFailed, setUnlockFailed] = useState(false)
  if (failed) return <Guarded title={frameTitle}><ActionError>{t('somethingWrong')}</ActionError><button type="button" className="button" onClick={reload}>{t('retry')}</button></Guarded>
  if (view?.state === 'gone') return null
  if (!view) return <Guarded title={frameTitle}><p className="muted" role="status">{t('loading')}</p></Guarded>
  async function act(message: FrameRequest) {
    setBusy(true)
    setError(null)
    try {
      await ask(message)
    } catch (problem) {
      if (problem instanceof Error && problem.message === 'offer_destination_changed') {
        setError('destination')
        reload()
      } else {
        setError('failed')
      }
      setBusy(false)
    }
  }
  const cancel = (
    <button type="button" className="button button-ghost" disabled={busy} onClick={() => void act({ type: 'passkeyCancel', token })}>
      {t('cancel')}
    </button>
  )
  const otherDevice = (
    <button type="button" className="button button-ghost" disabled={busy} onClick={() => void act({ type: 'passkeyFallback', token })}>
      {t('passkeyOtherDevice')}
    </button>
  )
  const failure = error && <ActionError>{t(error === 'destination' ? 'passkeyChooseDestination' : 'passkeyFailed')}</ActionError>
  const order = new Intl.Collator(language).compare
  if (view.state === 'locked') {
    return (
      <Guarded title={frameTitle}>
        <h1>{view.kind === 'create' ? t('passkeySaveTitle') : t('passkeySignInTitle', { site: view.site })}</h1>
        <p className="muted">{view.kind === 'create' ? t('passkeyLockedCreate', { site: view.site }) : t('passkeyLockedGet', { site: view.site })}</p>
        {failure}
        {unlockFailed && <ActionError>{t('offerUnlockFailed')}</ActionError>}
        <div className="actions">
          {cancel}
          {otherDevice}
          <button type="button" className="button button-primary" onClick={() => void ask({ type: 'openPopup' }).then((result) => setUnlockFailed(!result.opened), () => setUnlockFailed(true))}>
            {t('unlockVault')}
          </button>
        </div>
      </Guarded>
    )
  }
  if (view.state === 'exists') {
    return (
      <Guarded title={frameTitle}>
        <h1>{t('passkeySaveTitle')}</h1>
        <p className="muted">{t('passkeyExists', { site: view.site })}</p>
        {failure}
        <div className="actions">
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void act({ type: 'passkeyCancel', token })}>
            {t('passkeyOk')}
          </button>
        </div>
      </Guarded>
    )
  }
  if (view.state === 'get') {
    return (
      <Guarded title={frameTitle}>
        <h1>{t('passkeySignInTitle', { site: view.site })}</h1>
        {view.passkeys.length === 0 ? (
          <p className="muted">{t('passkeyNone', { site: view.site })}</p>
        ) : (
          <div className="list">
            {[...view.passkeys].sort((a, b) => order(a.userName, b.userName) || order(a.title, b.title)).map((p) => (
              <button key={p.id} type="button" className="row" disabled={busy} onClick={() => void act({ type: 'passkeySign', token, id: p.id })}>
                <span className="row-title">{p.userName || t('noUsername')}</span>
                <span className="row-subtitle">{`${p.title || t('untitled')} · ${p.vaultName}`}</span>
              </button>
            ))}
          </div>
        )}
        {failure}
        <div className="actions">
          {cancel}
          {otherDevice}
        </div>
      </Guarded>
    )
  }
  const options: Array<{ key: string; label: string; target: Target; replaces: boolean }> = [
    ...view.vaults.map((v) => ({ key: `vault:${v.id}`, label: t('passkeyNewLogin', { vault: v.name, workspace: v.workspaceName }), target: { vault: v.id }, replaces: false })),
    ...[...view.logins].sort((a, b) => order(a.title, b.title) || order(a.username, b.username)).map((l) => {
      const vars = { title: l.title || t('untitled'), username: l.username || t('noUsername'), vault: l.vaultName, workspace: l.workspaceName }
      return { key: `login:${l.id}`, label: l.hasPasskey ? t('passkeyReplaceIn', vars) : t('passkeyAddTo', vars), target: { login: l.id }, replaces: l.hasPasskey }
    }),
  ]
  const selected = chosen === null ? options[0] : options.find((o) => o.key === chosen)
  return (
    <Guarded title={frameTitle}>
      <h1>{t('passkeySaveTitle')}</h1>
      <p className="muted">{t('userOnSite', { username: view.userName || t('noUsername'), site: view.site })}</p>
      {options.length > 0 ? (
        <label className="field">
          <span>{t('passkeySaveTo')}</span>
          <select value={selected?.key ?? ''} onChange={(e) => setChosen(e.target.value)}>
            {!selected && <option value="" disabled>{t('passkeyChooseDestination')}</option>}
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="small muted">{t('offerNoVault')}</p>
      )}
      {selected?.replaces && <p className="small muted">{t('passkeyReplaceWarning')}</p>}
      {failure}
      <div className="actions">
        {cancel}
        {otherDevice}
        {selected && (
          <button type="button" className="button button-primary" disabled={busy} onClick={() => {
            setChosen(selected.key)
            void act({ type: 'passkeyCreate', token, target: selected.target })
          }}>
            {t('passkeySave')}
          </button>
        )}
      </div>
    </Guarded>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Sheet />
  </StrictMode>,
)
