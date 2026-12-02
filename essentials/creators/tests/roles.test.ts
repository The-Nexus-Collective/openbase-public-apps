import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import app from '../openbase.app'

const ROLE = 'partnerManager'

describe('who holds the Partner & Creator Manager role', () => {
  it('[S7] workspace admins hold Partner & Creator Manager from the start; a team lead with reports holds it only once an admin gives it', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const lead = createTestClient(app, { as: 'manager' })
    // Other tests give the role to the manager persona; take it back first, so the default shows.
    await admin.revokeRole(ROLE, TEST_PEOPLE.manager.id)
    expect((await admin.me()).access.roles).toContain(ROLE)
    const before = (await lead.me()).access
    expect(before.isManager).toBe(true)
    expect(before.reports.length).toBeGreaterThan(0)
    expect(before.roles).not.toContain(ROLE)
    expect(await admin.roleMembers(ROLE)).not.toContainEqual({ role: ROLE, userId: TEST_PEOPLE.manager.id })
    await admin.assignRole(ROLE, TEST_PEOPLE.manager.id)
    expect((await lead.me()).access.roles).toContain(ROLE)
  })
})
