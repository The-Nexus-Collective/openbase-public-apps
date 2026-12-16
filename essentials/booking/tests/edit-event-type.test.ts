import { expect, it } from 'vitest'
import { DEFAULT_WEEKLY_HOURS, type EventTypeShape, type PageResult } from '../shared/types'
import { as, expectFailure, hasPlatform } from './helpers'

it.runIf(hasPlatform)('changes the public address of a saved booking page without creating a second page', async () => {
  const owner = as('employee')
  const guest = as('visitor')
  const handle = 'alex'
  await owner.action('saveHost', { handle, name: 'Alex', timeZone: 'UTC', active: true })
  const details = { title: 'Consultation', duration: 30, hours: DEFAULT_WEEKLY_HOURS, active: true }
  const { eventType } = await owner.action<{ eventType: EventTypeShape }>('saveEventType', { ...details, slug: 'first-call' })
  const { eventType: edited } = await owner.action<{ eventType: EventTypeShape }>('saveEventType', {
    ...details, id: eventType.id, slug: 'consultation',
  })
  expect(edited.id).toBe(eventType.id)
  const page = await guest.action<PageResult>('page', { handle, slug: 'consultation' })
  expect(page.type?.id).toBe(eventType.id)
  expect((await expectFailure(guest.action('page', { handle, slug: 'first-call' }))).status).toBe(404)
})
