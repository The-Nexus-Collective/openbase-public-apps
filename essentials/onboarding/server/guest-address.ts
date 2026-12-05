import type { Ctx } from './model'

/**
 * The guest's private email kept for a run (option A, Till, 2026-12-05): only while the person is a guest, only for
 * mails to them. Read in one place (`personAddress`), written by HR's invite, erased by `eraseGuestAddress`.
 */
export async function guestAddressOf(ctx: Ctx, run: string): Promise<string | null> {
  const [row] = await ctx.db.collection('guestAddresses').list({ where: { run }, limit: 1 })
  return typeof row?.email === 'string' && row.email ? row.email : null
}

export async function keepGuestAddress(ctx: Ctx, run: string, email: string): Promise<void> {
  const rows = ctx.db.collection('guestAddresses')
  const [had] = await rows.list({ where: { run }, limit: 1 })
  if (had) await rows.update(had.id, { email }, { expectedVersion: had.version })
  else await rows.insert({ run, email })
}

/** Erases the copy, then deletes and purges the row: the value is gone, not only hidden in the trash. */
export async function eraseGuestAddress(ctx: Ctx, run: string): Promise<void> {
  const rows = ctx.db.collection('guestAddresses')
  for (const row of await rows.list({ where: { run }, limit: 10 })) {
    await rows.erase(row.id)
    await rows.delete(row.id)
    await rows.purge(row.id)
  }
}
