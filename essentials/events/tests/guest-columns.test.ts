import { expect, it } from 'vitest'
import { guestCells, matchesGuest, type Guest, type GuestFields } from '../shared/guest-list'
import { placeColumns } from '../src/pages/GuestViews'

const fields: GuestFields = { variants: [], questions: [
  { id: 'plus1_name', label: 'First name', type: 'text' },
  { id: 'plus1_nachname', label: 'Last name', type: 'text' },
] }
const guest: Guest = {
  id: 'id', name: 'Host', email: '', code: '', seats: 2, ticket: '', status: 'confirmed',
  variantId: '', variantLabel: null, checkedInAt: null, mailState: null, createdAt: '',
  answers: { plus1_name: 'Alex', plus1_nachname: 'Example' },
}

it('combines companion names for display and search and preserves older one-field replies', () => {
  expect(guestCells(guest, fields)).toMatchObject({ companion: 'Alex Example', answer_plus1_name: 'Alex' })
  expect(matchesGuest(guest, fields, { query: 'alex example', filter: 'all', variant: '' })).toBe(true)
  expect(guestCells({ ...guest, answers: { plus1_name: 'Full Name' } }, fields).companion).toBe('Full Name')
  expect(guestCells({ ...guest, answers: {} }, fields).companion).toBe('')
})

it('restores selected questions, widths and order without revealing newly added answers', () => {
  const columns = [{ key: 'name', label: 'Name' }, { key: 'a', label: 'Reworded', hidden: true }, { key: 'b', label: 'New', hidden: true }]
  const layout = { order: ['removed', 'a', 'name'], hidden: ['name'], sizes: { a: 185 } }
  expect(placeColumns(columns, layout)).toMatchObject([
    { key: 'a', size: 185, hidden: false }, { key: 'name', hidden: true }, { key: 'b', hidden: true },
  ])
  expect(placeColumns(columns.slice(0, 1), layout)[0]?.hidden).toBe(false)
})
