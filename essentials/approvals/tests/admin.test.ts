import { describe, expect, it } from 'vitest'
import { admin, as, CALLER, people, person, unique } from './helpers'

describe('setting up', () => {
  it('[S21] only approval admins set up policies, roles and apps', async () => {
    const employee = as('employee')
    await expect(employee.action('savePolicy', { callerApp: CALLER.id, kind: unique('kind'), name: 'Mine', steps: [{ sources: [person('employee')] }] })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('saveRole', { name: unique('Role') })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('allowApp', { app: CALLER.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    // Members read the apps allowed to ask, by name, to limit a delegation to some of them; not the others, not the policy counts.
    await admin.action('allowApp', { app: CALLER.id, allowed: true })
    const seen = await employee.action<{ items: { id: string; allowed: boolean; policies: number }[]; peopleReadable: boolean }>('callingApps', {})
    expect(seen.items.every((a) => a.allowed && a.policies === 0)).toBe(true)
    expect(seen.items.map((a) => a.id)).toContain(CALLER.id)
    expect(seen.peopleReadable).toBe(false)
    const listed = await as('member').collection('policies').list({ limit: 1 })
    expect(Array.isArray(listed)).toBe(true)
  })

  it('[S22] a policy has valid steps, names roles that exist, and is the only one for its app and kind', async () => {
    const kind = unique('kind')
    await expect(admin.action('savePolicy', { callerApp: CALLER.id, kind, name: 'Empty', steps: [] })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('savePolicy', { callerApp: CALLER.id, kind, name: 'Bad', steps: [{ sources: [{ type: 'role', role: people.admin.id }] }] })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('savePolicy', { callerApp: CALLER.id, kind, name: 'Late', steps: [{ sources: [person('manager')], remindAfter: 6, escalateAfter: 5 }] })).rejects.toMatchObject({ status: 400 })
    const made = await admin.action<{ id: string; callerName: string }>('savePolicy', { callerApp: CALLER.id, kind, name: unique('Leave'), steps: [{ sources: [person('manager')] }] })
    await expect(admin.action('savePolicy', { callerApp: CALLER.id, kind, name: 'Twice', steps: [{ sources: [person('manager')] }] })).rejects.toMatchObject({ status: 409 })
    const renamed = await admin.action<{ name: string }>('savePolicy', { policy: made.id, name: 'Leave, renamed' })
    expect(renamed.name).toBe('Leave, renamed')
    await admin.action('deletePolicy', { policy: made.id })
    expect(await admin.collection('policies').get(made.id)).toBeNull()
  })

  it('[S23] a role a policy names cannot be deleted until no policy names it', async () => {
    const role = await admin.action<{ id: string }>('saveRole', { name: unique('Finance'), description: 'Pays', people: [people.member.id] })
    await expect(admin.action('saveRole', { name: (await admin.collection('roles').get(role.id))!.name })).rejects.toMatchObject({ status: 409 })
    const p = await admin.action<{ id: string }>('savePolicy', { callerApp: CALLER.id, kind: unique('kind'), name: unique('Expenses'), steps: [{ sources: [{ type: 'role', role: role.id }] }] })
    await expect(admin.action('deleteRole', { role: role.id })).rejects.toMatchObject({ status: 409 })
    await admin.action('deletePolicy', { policy: p.id })
    expect(await admin.action('deleteRole', { role: role.id })).toEqual({ removed: role.id })
  })

  it('[S24] admins allow and stop the apps that ask for approvals', async () => {
    await admin.action('allowApp', { app: CALLER.id, allowed: true })
    const listed = await admin.action<{ items: { id: string; allowed: boolean }[] }>('callingApps', {})
    expect(listed.items.find((a) => a.id === CALLER.id)?.allowed).toBe(true)
    const stopped = await admin.action<{ apps: string[] }>('allowApp', { app: CALLER.id, allowed: false })
    expect(stopped.apps).not.toContain(CALLER.id)
    await admin.action('allowApp', { app: CALLER.id, allowed: true })
    await expect(admin.action('allowApp', { app: people.admin.id, allowed: true })).rejects.toMatchObject({ status: 404 })
  })
})
