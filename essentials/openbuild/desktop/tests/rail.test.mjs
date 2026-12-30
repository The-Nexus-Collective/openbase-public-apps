import { test } from 'node:test'
import { expect, plugin } from './expect.mjs'
import { all, memo } from './screen.mjs'

const { addRail } = plugin('./rail')

const workspace = (tenant, more) => ({ tenant, name: tenant.toUpperCase(), initials: tenant, color: '#111111', phase: 'ready', ...more })
const labels = (from) => all(from).map((n) => n.props.label).filter(Boolean)
const find = (from, key) => all(from).find((n) => n.props.key === key)

function setup({ workspaces, picked = null }) {
  const log = { selected: [], asked: [], settings: 0, menu: null }
  const state = { workspaces, person: { name: 'Mia', initials: 'M', color: '#222222' }, busy: false }
  const services = {
    Layout: { OpenSettings: () => void log.settings++ },
    Menu: { OpenAsync: async (menu) => ((log.menu = menu), picked) },
  }
  const store = {
    T: (key, values) => [key, ...Object.values(values ?? {})].join(' '),
    now: () => state,
    current: () => workspaces[0],
    version: () => 1,
    select: (tenant) => log.selected.push(tenant),
    ask: async (what) => log.asked.push(what),
    run: (work) => (log.last = work()),
  }
  let slot
  addRail({ GetService: (name) => services[name], AddSlot: (made) => (slot = made) }, store)
  return { log, slot, rail: slot.render(memo()) }
}

test('the rail has every workspace, marks the open one and switches to another', () => {
  const { log, slot, rail } = setup({ workspaces: [workspace('a'), workspace('b')] })
  expect(slot.at).toBe('window.right')
  expect(['a', 'b'].map((key) => find(rail, key).props.selected)).toEqual([true, false])
  find(rail, 'b').props.onPress()
  expect(log.selected).toEqual(['b'])
})

test('a workspace says that it is starting or did not open', () => {
  const { rail } = setup({ workspaces: [workspace('a', { phase: 'starting' }), workspace('b', { phase: 'failed' })] })
  expect(labels(rail).slice(1, 3)).toEqual(['workspace.starting A', 'workspace.failed B'])
  expect(all(find(rail, 'a')).some((n) => n.kind === 'loader')).toBe(true)
  expect(all(find(rail, 'b')).some((n) => n.props.fill === 'status-danger')).toBe(true)
})

test('below the workspaces stand adding one, and the person with settings and sign-out', async () => {
  const { log, rail } = setup({ workspaces: [workspace('a')], picked: 'out' })
  find(rail, 'add-workspace').props.onPress()
  find(rail, 'person').props.onPress()
  await log.last
  expect(log.menu.items.map((item) => item.id).filter(Boolean)).toEqual(['settings', 'out'])
  expect(log.asked).toEqual(['addWorkspace', 'signOut'])
})

test('without a workspace there is no rail', () => {
  expect(setup({ workspaces: [] }).rail).toBe(null)
})
