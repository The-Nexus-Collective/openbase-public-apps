import type { LandingModel } from '../shared/render'
import { starterDoc } from '../shared/starter'

export const model = (doc = starterDoc('en')): LandingModel => ({
  event: {
    id: 'e1',
    slug: 'night',
    title: 'Night <of> Lights',
    tagline: null,
    summary: null,
    startsAt: '2030-06-01T18:00:00.000Z',
    endsAt: null,
    timeZone: 'Europe/Berlin',
    venue: 'Hall',
    address: null,
    online: false,
    organizer: null,
    language: 'en',
    maxSeats: 2,
    privacyUrl: null,
    contactEmail: null,
  },
  tickets: [{ id: 't1', name: 'Admission', description: null, price: null, available: 3, state: 'open', salesEnd: null }],
  state: 'open',
  seatsLeft: 3,
  doc,
  assets: {},
})
