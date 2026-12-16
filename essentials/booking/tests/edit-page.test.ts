import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { HomePage } from '../src/pages/home'

const shell = vi.hoisted(() => ({
  active: true,
  navigate: vi.fn(),
  copy: vi.fn(),
  row: vi.fn<(props: { path?: string; onPress?: () => void; actions?: ReactNode }) => void>(),
  edit: vi.fn<(props: { onPress?: () => void }) => void>(),
}))

vi.mock('@openbase/app-sdk/react', () => ({
  useMe: () => ({ user: { id: 'owner' } }),
  useAction: () => ({}),
  useReadAction: () => ({ data: { url: 'https://booking.example.test' } }),
  useCollection: (_app: unknown, name: string) => {
    if (name === 'hosts') return { items: [{ id: 'host', handle: 'alex', calendar: 'work' }] }
    if (name === 'eventTypes') return { items: [{ id: 'existing', slug: 'intro', title: 'Intro', duration: 30, location: 'video', active: shell.active }] }
    return { items: [] }
  },
}))

vi.mock('@openbase/app-sdk/ui', async (original) => ({
  ...await original<typeof import('@openbase/app-sdk/ui')>(),
  useNavigate: () => shell.navigate,
  useStrings: () => ({ t: (key: string) => key }),
  ListItem: (props: Parameters<typeof shell.row>[0]) => {
    shell.row(props)
    return props.actions
  },
  Button: (props: { icon?: string; copy?: string; onPress?: () => void }) => {
    if (props.icon === 'copy') shell.copy(props.copy)
    if (props.icon === 'edit') shell.edit(props)
    return null
  },
}))

it.each([true, false])('opens the saved page from its row and edit button (active=%s)', (active) => {
  vi.clearAllMocks()
  shell.active = active
  renderToStaticMarkup(createElement(HomePage))
  if (active) expect(shell.copy).toHaveBeenCalledWith('https://booking.example.test/b/alex/intro')
  else expect(shell.copy).not.toHaveBeenCalled()
  const row = shell.row.mock.calls[0]?.[0]
  expect(row?.path).toBe('/types/existing')
  row?.onPress?.()
  expect(shell.navigate).toHaveBeenNthCalledWith(1, '/types/existing')
  shell.edit.mock.calls[0]?.[0].onPress?.()
  expect(shell.navigate).toHaveBeenNthCalledWith(2, '/types/existing')
})
