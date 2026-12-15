import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { askApproval } from '../server/absences'
import type { Absence, Ctx } from '../server/model'

type Row = { id: string; state: string; type: string; person: string; employment: string }

/**
 * The absences as the platform keeps them: `approve` goes only from `requested` and is refused with the platform's
 * conflict otherwise; `refuse` lets a test refuse an approval for another reason while the request still waits.
 */
function memoryCtx(rows: Row[], refuse?: string) {
  const calls: string[] = []
  const absences = {
    get: async (id: string) => {
      calls.push('get')
      const row = rows.find((r) => r.id === id)
      return row ? { ...row } : null
    },
    list: async () => [],
    transition: async (id: string, name: string) => {
      calls.push(name)
      const row = rows.find((r) => r.id === id)
      if (!row) throw new OpenBaseError(404, 'not_found', 'Record not found or changed')
      if (refuse) throw new OpenBaseError(409, 'conflict', refuse)
      if (name !== 'approve' || row.state !== 'requested') throw new OpenBaseError(409, 'conflict', `"${name}" is not possible in state "${row.state}"`)
      row.state = 'approved'
      return { ...row }
    },
  }
  const ctx = {
    db: { collection: (name: string) => (name === 'absences' ? absences : { list: async () => [] }) },
    formats: { get: async () => null },
  }
  return { ctx: ctx as unknown as Ctx, calls }
}

const sick = (): Row => ({ id: 'a1', state: 'requested', type: 'sick', person: 'p1', employment: 'e1' })

describe('a request two paths approve at once (OPEN-310)', () => {
  it('onAbsenceCreated and the daily run both approve a request that needs no approval: it is approved once and neither fails', async () => {
    const rows = [sick()]
    const { ctx, calls } = memoryCtx(rows)
    // The daily run read the account before onAbsenceCreated approved the new request: both act on it as requested.
    const read = { ...rows[0]! } as unknown as Absence
    await expect(Promise.all([askApproval(ctx, read, 'ask:a1'), askApproval(ctx, read, 'ask:a1')])).resolves.toBeDefined()
    expect(rows[0]!.state).toBe('approved')
    // Only the refused approval reads the request again.
    expect(calls).toEqual(['approve', 'approve', 'get'])
  })

  it('an approval refused while the request still waits stays an error', async () => {
    const rows = [sick()]
    const { ctx } = memoryCtx(rows, 'unique: an absence covers these days')
    await expect(askApproval(ctx, { ...rows[0]! } as unknown as Absence, 'ask:a1')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('covers') })
    expect(rows[0]!.state).toBe('requested')
  })
})
