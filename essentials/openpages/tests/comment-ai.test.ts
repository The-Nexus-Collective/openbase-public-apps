import { describe, expect, it } from 'vitest'
import { threadText } from '../src/pages/comment-ai'
import { as, home } from './helpers'

const manager = as('manager')

describe('AI in comments', () => {
  it('answers a question about a comment thread from the thread and the page', async () => {
    const page = { id: await home(manager) }
    const thread = threadText('opens on Monday', [
      { name: 'Ann', text: 'Is Monday still right?' },
      { name: 'Bo', text: 'Moved to Tuesday, see the mail.' },
    ])
    expect(thread).toBe('> opens on Monday\nAnn: Is Monday still right?\nBo: Moved to Tuesday, see the mail.')
    await manager.ai.script([{ match: 'Bo: Moved to Tuesday', text: 'The thread says Tuesday.' }], { reset: true })
    expect(await manager.action('writeWithAi', { page: page.id, mode: 'ask', question: 'When does it open?', selection: thread })).toEqual({ text: 'The thread says Tuesday.' })
  })
})
