import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { createTestClient, isOpenBaseTestRun, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { openAttachment, openAttachmentDescriptor, sealAttachment, sealAttachmentDescriptor } from '../src/attachments'
import { VaultKey } from '../src/crypto/vault'
import type { Responses } from '../src/dtos'
import { EMPTY } from '../src/item'
import { encrypt } from '../src/sealing'
import { vaultActions } from '../src/vault-api'
import { testIdentity, testProfile } from './identity'

describe.skipIf(!isOpenBaseTestRun())('Vault file attachments', () => {
  const who = testIdentity(TEST_PEOPLE.employee.id)
  const guest = testIdentity(TEST_PEOPLE.colleague.id)
  const keys: VaultKey[] = []
  const client = () => createTestClient(app, { as: 'employee' })
  const guestClient = () => createTestClient(app, { as: 'colleague' })
  const bytes = new TextEncoder().encode('not a real document')
  const description = { name: 'fixture-private.txt', mediaType: 'text/plain' }

  beforeAll(async () => {
    const [ownerProfile, guestProfile] = await Promise.all([testProfile(who), testProfile(guest)])
    const setup = (p: typeof ownerProfile) => ({ format: p.format, publicKey: p.publicKey, salt: p.salt, encryptedPrivateKey: JSON.stringify(p.encryptedPrivateKey) })
    await Promise.all([
      vaultActions(client())('setupProfile', setup(ownerProfile)),
      vaultActions(guestClient())('setupProfile', setup(guestProfile)),
    ])
  })
  afterAll(() => { who.lock(); guest.lock(); keys.forEach((key) => key.lock()) })

  async function entry(notes = '') {
    const api = client(), act = vaultActions(api)
    const key = await VaultKey.create(crypto.randomUUID())
    keys.push(key)
    const grant = (recipient: typeof who) => JSON.stringify(who.grant(key, recipient.publicKey, {
      vaultId: key.vaultId, keyVersion: 1, recipientId: recipient.personId,
    }))
    const { results: [first] } = await act('createVault', {
      kind: 'shared', keyId: key.vaultId, encryptedName: encrypt(key, 'Shared fixture', { vaultId: key.vaultId, keyVersion: 1, itemId: 'name', revision: 1 }), wrappedKey: grant(who),
    })
    const { results: [shared] } = await act('grantAccess', {
      vault: first.id, expectedVersion: first.version, recipient: guest.personId, wrappedKey: grant(guest), keyVersion: 1, role: 'viewer',
    })
    const context = { vaultId: key.vaultId, itemId: crypto.randomUUID() }
    const { results: [vault, item] } = await act('saveItem', {
      vault: first.id, expectedVersion: shared.version, keyId: context.itemId, keyVersion: 1,
      payload: encrypt(key, { ...EMPTY, kind: 'note', title: 'Fixture entry', notes }, { ...context, keyVersion: 1, revision: 1 }),
    })
    return { api, act, key, context, vault, item }
  }

  function text(fixture: Awaited<ReturnType<typeof entry>>, item: Awaited<ReturnType<typeof entry>>['item']) {
    const bytes = fixture.key.decrypt(JSON.parse(item.payload), { ...fixture.context, keyVersion: item.keyVersion, revision: item.version })
    try { return JSON.parse(new TextDecoder().decode(bytes)) as typeof EMPTY }
    finally { bytes.fill(0) }
  }

  async function attach(fixture: Awaited<ReturnType<typeof entry>>) {
    const { api, key, context, vault, item } = fixture
    const input = { vault: vault.id, item: item.id, expectedItemVersion: item.version }
    const { attachment, sealed } = sealAttachment(bytes, description, context)
    const { keyVersion } = await api.action<Responses['prepareAttachment']>('prepareAttachment', input)
    const blob = await api.files.upload(new Blob([sealed], { type: 'application/octet-stream' }), { collection: 'attachments', field: 'blob', name: 'vault-attachment.bin' })
    const currentText = text(fixture, item)
    const payload = encrypt(key, currentText, { ...context, keyVersion, revision: item.version + 1 })
    return api.action<Responses['saveAttachment']>('saveAttachment', { ...input, keyVersion, blob, payload, descriptor: sealAttachmentDescriptor(key, context.itemId, attachment) })
  }

  it('lets an invited viewer retrieve ciphertext without exposing file metadata to storage', async () => {
    const fixture = await entry()
    const { attachment: saved } = await attach(fixture)
    const viewer = guestClient()
    const found = await viewer.action<Responses['getAttachment']>('getAttachment', { vault: fixture.vault.id, item: fixture.item.id })
    expect(found?.id).toBe(saved.id)
    expect(JSON.stringify(found)).not.toContain(description.name)
    const blob = await viewer.files.download(saved.blob.id)
    const metadata = openAttachmentDescriptor(fixture.key, fixture.item.keyId, saved.descriptor)
    expect(openAttachment(new Uint8Array(await blob.arrayBuffer()), metadata, fixture.context)).toEqual(bytes)
  })

  it('[S29] attaches a file without overwriting existing text', async () => {
    const fixture = await entry('existing synthetic text')
    const { attachment, results: [, item] } = await attach(fixture)
    expect(text(fixture, item).notes).toBe('existing synthetic text')
    expect(item.attachmentRecord).toBe(attachment.id)
  })

  it('adds text without changing a file already on the entry', async () => {
    const fixture = await entry()
    const { attachment, results: [vault, item] } = await attach(fixture)
    const payload = encrypt(fixture.key, { ...text(fixture, item), notes: 'added synthetic text' }, { ...fixture.context, keyVersion: 1, revision: item.version + 1 })
    const { results: [, updated] } = await fixture.act('saveItem', { vault: vault.id, item: item.id, expectedVersion: vault.version, expectedItemVersion: item.version, keyId: item.keyId, keyVersion: 1, payload })
    expect(text(fixture, updated).notes).toBe('added synthetic text')
    expect(await fixture.act('getAttachment', { vault: vault.id, item: item.id })).toEqual(attachment)
  })

  it('does not issue reusable links for a staged Vault upload', async () => {
    const api = client()
    const { sealed } = sealAttachment(bytes, description, { vaultId: crypto.randomUUID(), itemId: crypto.randomUUID() })
    const blob = await api.files.upload(new Blob([sealed], { type: 'application/octet-stream' }), { collection: 'attachments', field: 'blob', name: 'vault-attachment.bin' })
    await expect(api.files.link(blob.id)).rejects.toMatchObject({ status: 403 })
  })

  it('requires an authenticated download instead of issuing a link for an attached file', async () => {
    const fixture = await entry()
    const { attachment } = await attach(fixture)
    await expect(fixture.api.files.link(attachment.blob.id)).rejects.toMatchObject({ status: 403 })
    await expect(guestClient().files.link(attachment.blob.id)).rejects.toMatchObject({ status: 403 })
    expect((await guestClient().files.download(attachment.blob.id)).size).toBe(attachment.blob.size)
  })

  it('[S30] refuses to stage a file for a viewer', async () => {
    const { vault, item } = await entry()
    await expect(vaultActions(guestClient())('prepareAttachment', { vault: vault.id, item: item.id, expectedItemVersion: item.version })).rejects.toThrow()
  })

  it('cuts off both file sessions when a vault is deleted and restores them only for the owner', async () => {
    const fixture = await entry()
    const { attachment, results: [vault, item] } = await attach(fixture)
    const req = { vault: vault.id, item: item.id }
    const viewer = guestClient()
    expect((await viewer.files.download(attachment.blob.id)).size).toBe(attachment.blob.size)
    const deletion = await fixture.act('deleteSharedVault', { vault: vault.id, expectedVersion: vault.version, confirmed: true })
    expect(deletion.state).toBe('deleted')
    await Promise.all([
      expect(fixture.act('getAttachment', req)).rejects.toThrow(),
      expect(viewer.action('getAttachment', req)).rejects.toThrow(),
      expect(fixture.api.files.download(attachment.blob.id)).rejects.toThrow(),
      expect(viewer.files.download(attachment.blob.id)).rejects.toThrow(),
    ])
    await fixture.act('restoreSharedVault', { vault: vault.id, expectedVersion: deletion.version })
    const restored = await fixture.act('getAttachment', req)
    expect(restored).toEqual(attachment)
    const cipher = await fixture.api.files.download(attachment.blob.id)
    const metadata = openAttachmentDescriptor(fixture.key, item.keyId, attachment.descriptor)
    expect(openAttachment(new Uint8Array(await cipher.arrayBuffer()), metadata, fixture.context)).toEqual(bytes)
    await expect(viewer.files.download(attachment.blob.id)).rejects.toThrow()
  })

  it('[S31] stops serving the descriptor and file after the member is removed', async () => {
    const fixture = await entry()
    const { vault, item, act } = fixture
    const { attachment: saved, results: [currentVault, currentItem] } = await attach(fixture)
    await act('revokeAccess', { vault: vault.id, expectedVersion: currentVault.version, recipient: guest.personId })
    const viewer = guestClient()
    await expect(vaultActions(viewer)('getAttachment', { vault: vault.id, item: item.id })).rejects.toThrow()
    await expect(viewer.files.download(saved.blob.id)).rejects.toThrow()
  })

  it('rotates an attachment descriptor with its entry without replacing the blob', async () => {
    const fixture = await entry()
    const { attachment, results: [vault, item] } = await attach(fixture)
    const next = await VaultKey.create(fixture.key.vaultId, 2)
    keys.push(next)
    const { results } = await fixture.act('revokeAccess', { vault: vault.id, expectedVersion: vault.version, recipient: guest.personId })
    const revoked = results.find((result) => 'id' in result && result.id === vault.id)
    if (!revoked || !('version' in revoked)) throw new Error('Vault revocation revision not returned')
    const wrappedKey = JSON.stringify(who.grant(next, who.publicKey, { vaultId: next.vaultId, keyVersion: 2, recipientId: who.personId }))
    await fixture.act('startRotation', { vault: vault.id, expectedVersion: revoked.version, keyVersion: 2, grants: [{ recipient: who.personId, wrappedKey }] })
    const payload = encrypt(next, text(fixture, item), { ...fixture.context, keyVersion: 2, revision: item.version + 1 })
    const rotation = { vault: vault.id, keyVersion: 2 }
    const row = { id: item.id, expectedItemVersion: item.version, payload }
    await expect(fixture.act('rotateItems', { ...rotation, items: [row] })).rejects.toMatchObject({ code: 'attachment_rotation_required' })
    const descriptor = openAttachmentDescriptor(fixture.key, item.keyId, attachment.descriptor)
    const { results: [updated] } = await fixture.act('rotateItems', { ...rotation, items: [{ ...row, attachmentDescriptor: sealAttachmentDescriptor(next, item.keyId, descriptor) }] })
    await fixture.act('finishRotation', { ...rotation, expectedVersion: updated.version, encryptedName: encrypt(next, 'Shared fixture', { vaultId: next.vaultId, keyVersion: 2, itemId: 'name', revision: 1 }) })
    const current = await fixture.act('getAttachment', { vault: vault.id, item: item.id })
    expect(current).toMatchObject({ blob: attachment.blob, keyVersion: 2 })
    expect(openAttachmentDescriptor(next, item.keyId, current!.descriptor)).toEqual(descriptor)
  })

  it('hides the attachment when its entry is deleted', async () => {
    const fixture = await entry()
    const { vault, item, act, api } = fixture
    const { attachment: saved, results: [currentVault, currentItem] } = await attach(fixture)
    await act('deleteItem', { vault: vault.id, item: item.id, expectedVersion: currentVault.version, expectedItemVersion: currentItem.version })
    await expect(act('getAttachment', { vault: vault.id, item: item.id })).rejects.toThrow()
    await expect(api.files.download(saved.blob.id)).rejects.toThrow()
  })
})
