import { describe, expect, it } from 'vitest'
import { followInput, levelOf } from '../src/pages/updates'
import { as } from './helpers'

const employee = as('employee')

describe('the notify level of an update', () => {
  it('reads the level of a followed page as the page menu shows it', () => {
    expect(levelOf(undefined)).toBe('off')
    expect(levelOf({ page: 'p', on: false, updates: true })).toBe('off')
    expect(levelOf({ page: 'p', on: true, updates: true })).toBe('updates')
    expect(levelOf({ page: 'p', on: true, comments: 'replies' })).toBe('replies')
    expect(levelOf({ page: 'p', on: true })).toBe('all')
  })

  it('sets the level chosen on an update for the page it is about', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Dock Schedule' })).id
    await employee.action('follow', followInput(page, 'replies'))
    const [replies] = await employee.collection('follows').list({ where: { page } })
    expect(levelOf(replies as never)).toBe('replies')
    await employee.action('follow', followInput(page, 'updates'))
    const [updates] = await employee.collection('follows').list({ where: { page } })
    expect(levelOf(updates as never)).toBe('updates')
  })
})
