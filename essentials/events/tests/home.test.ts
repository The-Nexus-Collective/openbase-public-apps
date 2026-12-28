// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ role: 'visitor', asked: [] as string[], props: null as Record<string, unknown> | null }))
const event = { id: 'one', title: 'Party', startsAt: '2999-05-12T18:00:00.000Z', timeZone: 'Europe/Berlin', published: true, page: null }

vi.mock('@openbase/app-sdk/react', () => ({
  useMe: () => ({ user: { id: 'u', role: state.role }, env: 'live', access: { isAdmin: false, roles: [] } }),
  useAction: () => vi.fn(),
  useCollection: (_app: unknown, name: string) => {
    state.asked.push(name)
    return { items: name === 'events' ? [event] : [], loading: false }
  },
}))
vi.mock('@openbase/app-sdk/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Page: ({ children }: { children?: unknown }) => children,
  Canvas: ({ props }: { props: Record<string, unknown> }) => {
    state.props = props
    return null
  },
  useNavigate: () => vi.fn(),
  useShellContext: () => ({ locale: 'en', user: null }),
}))

const { HomePage } = await import('../src/pages/home')

describe('the start page', () => {
  beforeEach(() => {
    state.asked = []
    state.props = null
  })

  it('shows a visitor the published events, although the platform gives visitors a user', () => {
    state.role = 'visitor'
    renderToStaticMarkup(createElement(HomePage))
    expect(state.props).toMatchObject({ visitor: true, events: [{ id: 'one' }] })
    expect(state.asked).not.toContain('eventTeams')
  })

  it('shows a member only the events shared with them', () => {
    state.role = 'member'
    renderToStaticMarkup(createElement(HomePage))
    expect(state.props).toMatchObject({ visitor: false, events: [] })
  })
})
