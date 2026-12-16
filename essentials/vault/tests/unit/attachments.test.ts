import { describe, expect, it } from 'vitest'
import { attachmentFileName, isAttachment, openAttachment, openAttachmentDescriptor, sealAttachment, sealAttachmentDescriptor } from '../../src/attachments'

import { VaultKey } from '../../src/crypto/vault'

const context = { vaultId: '16a37be0-d470-4d86-b9b1-bb41efd5995f', itemId: 'c213157e-b0ad-4592-abdb-0890712d6d81' }
const info = { name: 'my document.txt', mediaType: 'text/plain' }
const plain = new TextEncoder().encode('This is a synthetic file in an encrypted test vault.')

describe('Vault attachments', () => {
  it('round-trips the original bytes with metadata kept out of the stored blob', () => {
    const { attachment, sealed } = sealAttachment(plain, info, context)
    expect(attachment).toMatchObject({ ...info, bytes: plain.length })
    expect(isAttachment(attachment)).toBe(true)
    const stored = new TextDecoder().decode(sealed)
    expect(stored).not.toContain(info.name)
    expect(stored).not.toContain(info.mediaType)
    expect(stored).not.toContain(new TextDecoder().decode(plain))
    expect(openAttachment(sealed, attachment, context)).toEqual(plain)
  })

  it('makes a fresh envelope for the same file', () => {
    expect(sealAttachment(plain, info, context).sealed).not.toEqual(sealAttachment(plain, info, context).sealed)
  })

  it('accepts a user-selected empty file', () => {
    const { attachment, sealed } = sealAttachment(new Uint8Array(), info, context)
    expect(openAttachment(sealed, attachment, context)).toEqual(new Uint8Array())
  })

  it('binds the ciphertext to the entry and encrypted metadata', () => {
    const { attachment, sealed } = sealAttachment(plain, info, context)
    expect(() => openAttachment(sealed, attachment, { ...context, itemId: crypto.randomUUID() })).toThrow()
    expect(() => openAttachment(sealed, { ...attachment, name: 'different.txt' }, context)).toThrow()
  })

  it('rewraps private file metadata during vault key rotation without reopening the blob', async () => {
    const before = await VaultKey.create(context.vaultId)
    const after = await VaultKey.create(context.vaultId, 2)
    const { attachment, sealed } = sealAttachment(plain, info, context)
    const stored = sealAttachmentDescriptor(before, context.itemId, attachment)
    const rotated = sealAttachmentDescriptor(after, context.itemId, openAttachmentDescriptor(before, context.itemId, stored))
    expect(openAttachment(sealed, openAttachmentDescriptor(after, context.itemId, rotated), context)).toEqual(plain)
    expect(() => openAttachmentDescriptor(before, context.itemId, rotated)).toThrow()
    before.lock()
    after.lock()
  })

  it('cleans file paths for downloads', () => {
    expect(attachmentFileName('private/path\\report.txt')).toBe('report.txt')
    expect(attachmentFileName('')).toBe('file')
  })
})
