import { useEffect, useRef, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { Banner, Button, Section, Stack, Text, beginLocalSave, readLocalFile, saveLocalFile, useShellContext } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import {
  MAX_ATTACHMENT_BYTES, openAttachment, openAttachmentDescriptor, sealAttachment, sealAttachmentDescriptor,
} from './attachments'
import type { VaultSession } from './crypto/session'
import type { AttachmentRecord, ItemRecord, VaultRecord } from './dtos'
import type { Key, T } from './i18n'
import type { Contents } from './item'
import { encrypt } from './sealing'
import { sessionGeneration } from './session-state'
import { vaultActions } from './vault-api'

const api = createClient(app)
const action = vaultActions(api)

export function AttachmentPanel({ item, vault, content, session, generation, canEdit, t, onSaved }: {
  item: ItemRecord; vault: VaultRecord; content: Contents; session: VaultSession; generation: number; canEdit: boolean; t: T
  onSaved: (vault: VaultRecord, item: ItemRecord) => void
}) {
  const [record, setRecord] = useState<AttachmentRecord | null>(null)
  const shell = useShellContext()
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<Key | null>(null)
  const mounted = useRef(false)
  const active = () => mounted.current && sessionGeneration() === generation && !session.locked
  const context = { vaultId: vault.keyId, itemId: item.keyId }

  useEffect(() => {
    mounted.current = true
    let current = true
    void action('getAttachment', { vault: vault.id, item: item.id }).then((attachment) => {
      if (!current || generation !== sessionGeneration()) return
      setRecord(attachment)
      setLoaded(true)
    }, () => {
      if (current && generation === sessionGeneration()) setError('attachmentReadFailed')
    })
    return () => { current = false; mounted.current = false }
  }, [generation, item.id, vault.id])

  const descriptor = (attachment: AttachmentRecord) =>
    openAttachmentDescriptor(session.vault(vault.keyId, attachment.keyVersion), item.keyId, attachment.descriptor)
  let name: string | null = null
  if (record && active()) {
    try { name = descriptor(record).name } catch { /* An unsupported or unavailable key cannot open the attachment. */ }
  }

  async function add() {
    if (!active() || busy || !canEdit || record || !shell.localFiles) return
    setBusy(true); setError(null)
    let bytes: Uint8Array | undefined
    try {
      const file = await readLocalFile({ maxBytes: MAX_ATTACHMENT_BYTES })
      if (!file) return
      bytes = file.bytes
      if (!active()) return
      const expected = { vault: vault.id, item: item.id, expectedItemVersion: item.version }
      const { keyVersion } = await action('prepareAttachment', expected)
      if (!active()) return
      const { attachment, sealed } = sealAttachment(bytes, { name: file.name, mediaType: file.mediaType ?? 'application/octet-stream' }, context)
      const key = session.vault(vault.keyId, keyVersion)
      const metadata = sealAttachmentDescriptor(key, item.keyId, attachment)
      const payload = encrypt(key, content, { ...context, keyVersion, revision: item.version + 1 })
      bytes.fill(0)
      const blob = await api.files.upload(new Blob([sealed], { type: 'application/octet-stream' }), { collection: 'attachments', field: 'blob', name: 'vault-attachment.bin' })
      if (!active()) return
      const { attachment: saved, results: [changedVault, changedItem] } = await action('saveAttachment', { ...expected, keyVersion, payload, descriptor: metadata, blob })
      if (!active()) return
      setRecord(saved); onSaved(changedVault, changedItem)
    } catch { if (active()) setError('attachmentWriteFailed') }
    finally { bytes?.fill(0); if (active()) setBusy(false) }
  }

  async function download() {
    if (!active() || !record || busy || !shell.localSave) return
    setBusy(true); setError(null)
    let plain: Uint8Array | undefined
    try {
      const ticket = await beginLocalSave()
      if (!active()) return
      if (!ticket) throw new Error('No local save permission')
      const current = await action('getAttachment', { vault: vault.id, item: item.id })
      if (!active()) return
      if (!current || current.id !== record.id) throw new Error('Attachment changed')
      const sealed = new Uint8Array(await (await api.files.download(current.blob.id)).arrayBuffer())
      if (!active()) return
      const metadata = descriptor(current)
      plain = openAttachment(sealed, metadata, context)
      if (!(await saveLocalFile(ticket, { name: metadata.name, bytes: plain }))) throw new Error('Local save refused')
    } catch { if (active()) setError('attachmentReadFailed') }
    finally { plain?.fill(0); if (active()) setBusy(false) }
  }

  if (!loaded && !error) return null
  if (!canEdit && !record && !error) return null
  return (
    <Section title={t('attachment')}>
      <Stack gap="sm">
        {error && <Banner tone="danger">{t(error)}</Banner>}
        {record && (name
          ? <Stack direction="horizontal" justify="between" align="center"><Text>{name}</Text><Button disabled={!shell.localSave} loading={busy} onPress={() => void download()}>{t('attachmentDownload')}</Button></Stack>
          : <Text tone="muted">{t('attachmentReadFailed')}</Text>)}
        {loaded && canEdit && !record && shell.localFiles && (
          <>
            <Text tone="muted">{t('attachmentChoose')}</Text>
            <Button loading={busy} onPress={() => void add()}>{t('attachmentAdd')}</Button>
          </>
        )}
      </Stack>
    </Section>
  )
}
