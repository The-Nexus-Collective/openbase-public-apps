import { describe, expect, it } from 'vitest'
import { hookBody, hookSignature, maskedUrl } from '../server/automations'
import type { DatabaseSchema } from '../openbase.app'

const schema: DatabaseSchema = {
  properties: [
    { id: 'p1', name: 'Company', type: 'text', slot: 't1' },
    { id: 'p2', name: 'Go', type: 'button', slot: '' },
  ],
}
const target = { db: { id: 'db1', title: 'Leads' }, schema, rows: [{ id: 'r1', title: 'Acme <Inc>', icon: null, values: { p1: 'Acme' } }] }

describe('what webhooks send', () => {
  it('posts the rows with their properties by name, without buttons', () => {
    const body = JSON.parse(hookBody({ id: 'a1', name: 'Tell' }, { kind: 'webhook', url: 'https://h.example.com/x' }, target, 'k:0'))
    expect(body).toMatchObject({ delivery: 'k:0', automation: { id: 'a1', name: 'Tell' }, database: { id: 'db1', title: 'Leads' }, rows: [{ id: 'r1', title: 'Acme <Inc>', properties: { Company: 'Acme' } }] })
    expect(body.rows[0].properties).not.toHaveProperty('Go')
  })

  it('writes Slack text with the name, the message and the escaped row titles', () => {
    const body = JSON.parse(hookBody({ id: 'a1', name: 'Tell' }, { kind: 'slack', url: 'https://hooks.slack.com/services/x', message: 'New & hot' }, target, 'k:0'))
    expect(body).toEqual({ text: '*Tell* · Leads\nNew &amp; hot\n• Acme &lt;Inc&gt;' })
  })

  it('signs the time and the body with HMAC-SHA256', async () => {
    expect(await hookSignature('whsec_1', '1700000000', '{"a":1}')).toBe('t=1700000000,v1=2bacf7b77f8a947e36777d445799846ce8389284516e77b94f239ef893b8def7')
  })

  it('shows an address only as its origin', () => {
    expect(maskedUrl('https://hooks.slack.com/services/T/B/secret')).toBe('https://hooks.slack.com/…')
  })
})
