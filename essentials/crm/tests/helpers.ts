import { createTestClient, TEST_APPS, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const admin = createTestClient(app, { as: 'admin' })
export const member = createTestClient(app, { as: 'member' })
export const colleague = createTestClient(app, { as: 'colleague' })
export const employee = createTestClient(app, { as: 'employee' })
export const callerApp = createTestClient(app, { app: 'caller' })

export const as = (who: TestPersona) => createTestClient(app, { as: who })

let seq = 0
export function unique(prefix: string): string {
  seq += 1
  return `${prefix}-${Date.now().toString(36)}-${seq}`
}

export function domainOf(prefix: string): string {
  return `${unique(prefix).toLowerCase().replace(/[^a-z0-9-]/g, '')}.example.com`
}

export function emailOf(prefix: string): string {
  return `${unique(prefix).toLowerCase().replace(/[^a-z0-9-]/g, '')}@example.com`
}

export function isoDay(offsetDays = 0): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

export async function settle(): Promise<void> {
  await admin.triggers.settle()
}

export { TEST_APPS, TEST_PEOPLE }
