import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { EMPTY, MAX_ITEM_TEXT } from '../../../src/item'
import type { Destination, NewItem as ItemDraft } from '../keyring'
import type { T } from '../strings'
import { website } from '../website'
import { freshDraft, MAX_DRAFT_NOTES, type NewDraft } from '../new-draft'
import { ask, Refused } from './ask'
import { IconButton } from './IconButton'

const encoder = new TextEncoder()

function noteTooLarge(title: string, notes: string): boolean {
  if (notes.length > MAX_ITEM_TEXT) return true
  // Use the trimmed title and the same complete payload the keyring seals.
  const bytes = encoder.encode(JSON.stringify({ ...EMPTY, kind: 'note', title: title.trim(), notes }))
  try { return bytes.length > MAX_ITEM_TEXT } finally { bytes.fill(0) }
}

export function NewItem({ t, onDone, onLock }: { t: T; onDone: () => void; onLock: () => void }) {
  const [destinations, setDestinations] = useState<Destination[] | null>(null)
  const [ready, setReady] = useState(false)
  const [draft, setDraft] = useState<NewDraft>(() => freshDraft())
  const draftRef = useRef(draft)
  const draftId = useRef('')
  const [shown, setShown] = useState(false)
  const { destination, kind, title, username, password, url, notes } = draft
  const noteId = useId()
  const noteSizeHint = noteId + '-size'
  const oversizedNote = kind === 'note' && noteTooLarge(title, notes)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const chosen = destinations?.some(({ id }) => id === destination) ? destination : destinations?.[0]?.id ?? ''
  const invalidUrl = kind === 'login' && !!url.trim() && !website(url)
  const fail = (reason: unknown) => {
    if (reason instanceof Refused && reason.message === 'locked') onLock()
    else setError(true)
  }

  function change<K extends keyof NewDraft>(key: K, value: NewDraft[K]) {
    const id = draftId.current
    if (!id) return
    const next = { ...draftRef.current, [key]: value }
    draftRef.current = next
    setDraft(next)
    void ask({ type: 'saveNewItemDraft', id, draft: next }).catch(fail)
  }

  useEffect(() => {
    let cancelled = false
    void Promise.all([ask({ type: 'itemDestinations' }), ask({ type: 'newItemDraft' })]).then(([items, saved]) => {
      if (cancelled) return
      draftId.current = saved.id
      draftRef.current = saved.draft
      setDraft(saved.draft)
      setDestinations(items)
      setReady(true)
    }, (reason: unknown) => {
      if (!cancelled) fail(reason)
    })
    return () => { cancelled = true }
  }, [])

  async function generate() {
    setError(false)
    setBusy(true)
    try {
      change('password', await ask({ type: 'generatePassword' }))
    } catch (reason) {
      fail(reason)
    } finally {
      setBusy(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!chosen || !title.trim() || invalidUrl || oversizedNote || busy) return
    const item: ItemDraft = kind === 'note' ? { kind, title, notes } : { kind, title, username, password, url }
    setError(false)
    setBusy(true)
    try {
      await ask({ type: 'createItem', destination: chosen, item, draftId: draftId.current })
      onDone()
    } catch (reason) {
      fail(reason)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card stack">
      {error && <p className="field-error" role="alert">{t('somethingWrong')}</p>}
      {!ready || destinations === null ? (!error && <p className="muted">{t('loading')}</p>) : !destinations.length ? (
        <p className="muted">{t('offerNoVault')}</p>
      ) : (
        <form className="stack" onSubmit={(event) => void save(event)}>
          <label className="field">
            <span>{t('chooseItemType')}</span>
            <select value={kind} disabled={busy} onChange={(event) => change('kind', event.target.value === 'note' ? 'note' : 'login')}>
              <option value="login">{t('typeLogin')}</option>
              <option value="note">{t('typeSecureNote')}</option>
            </select>
          </label>
          <label className="field">
            <span>{t('title')}</span>
            <input autoFocus required value={title} maxLength={256} disabled={busy} onChange={(event) => change('title', event.target.value)} />
          </label>
          {kind === 'login' ? (
            <>
              <label className="field">
                <span>{t('username')}</span>
                <input value={username} maxLength={1024} autoComplete="off" disabled={busy} onChange={(event) => change('username', event.target.value)} />
              </label>
              <div className="new-password">
                <label className="field">
                  <span>{t('password')}</span>
                  <input type={shown ? 'text' : 'password'} autoComplete="new-password" spellCheck={false}
                    value={password} maxLength={1024} disabled={busy} onChange={(event) => change('password', event.target.value)} />
                </label>
                <IconButton icon={shown ? 'hide' : 'show'} label={t(shown ? 'hide' : 'show')} onClick={() => setShown(!shown)} />
              </div>
              <button type="button" className="button" disabled={busy} onClick={() => void generate()}>{t('generatePassword')}</button>
              <label className="field">
                <span>{t('website')}</span>
                <input value={url} maxLength={2048} inputMode="url" disabled={busy} aria-invalid={invalidUrl}
                  onChange={(event) => change('url', event.target.value)} />
                {invalidUrl && <span className="field-error">{t('invalidWebsite')}</span>}
              </label>
            </>
          ) : (
            <div className="field">
              <label htmlFor={noteId}>{t('notes')}</label>
              <textarea id={noteId} value={notes} maxLength={MAX_DRAFT_NOTES} rows={4} disabled={busy} aria-invalid={oversizedNote}
                aria-describedby={oversizedNote ? noteSizeHint : undefined} onChange={(event) => change('notes', event.target.value)} />
              <span id={noteSizeHint} className={oversizedNote ? 'field-error' : undefined} role="status" hidden={!oversizedNote}>
                {oversizedNote ? t('noteTooLarge') : ''}
              </span>
            </div>
          )}
          <label className="field">
            <span>{t('offerSaveIn')}</span>
            <select value={chosen} disabled={busy} onChange={(event) => change('destination', event.target.value)}>
              {destinations.map((item) => <option key={item.id} value={item.id}>{t('inVault', { vault: item.name, workspace: item.workspaceName })}</option>)}
            </select>
          </label>
          <button type="submit" className="button button-primary" disabled={busy || !title.trim() || invalidUrl || oversizedNote}>{t('save')}</button>
        </form>
      )}
    </section>
  )
}
