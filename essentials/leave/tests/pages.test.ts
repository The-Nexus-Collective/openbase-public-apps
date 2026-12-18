import { describe, expect, it } from 'vitest'
import main from '../src/main.tsx?raw'
import help from '../src/help.tsx?raw'
import settings from '../src/pages/settings.tsx?raw'
import calendar from '../src/pages/calendar.tsx?raw'
import hrDesk from '../src/pages/hr.tsx?raw'
import mine from '../src/pages/mine.tsx?raw'
import en from '../strings/en.json'

describe('HR Leave’s pages: structure and help (UI review 2026-12-09)', () => {
  it('shows HR’s pages only to HR, together, and Team only to managers and HR', () => {
    for (const path of ['/hr', '/plan', '/import', '/settings', '/team']) expect(main).toMatch(new RegExp(`'${path}': \\{[^}]*nav: false`))
    expect(main).toMatch(/sections: hr\s*\?/)
    expect(main).toMatch(/items: hr \|\| manager \?/)
  })

  it('keeps old links to Setup working', () => {
    expect(main).toMatch(/'\/setup': \{[^}]*component: SettingsPage/)
  })

  it('puts the app’s own settings first and the other apps last', () => {
    expect(settings).toContain("const AREAS = ['types', 'policies', 'plan', 'hr', 'connections'] as const")
  })

  it('lists the types in one table, archived ones in the same table', () => {
    expect(settings).not.toContain('archivedTypes')
  })

  it('explains every term it offers help for', () => {
    const table = en as Record<string, string>
    for (const [, key] of settings.matchAll(/(?:text|term): '([A-Za-z_-]+)'/g)) expect(table[key!], key).toBeTruthy()
  })

  it('says for every setup step when one needs it and when to skip it, and HR finishes the setup for everyone (UI rule 7)', () => {
    const table = en as Record<string, string>
    const steps = [...settings.matchAll(/step\('([A-Za-z]+)'/g)].map((m) => m[1]!)
    expect(steps.length).toBeGreaterThan(5)
    for (const id of steps) for (const key of [`setup_${id}`, `setup_${id}_need`, `setup_${id}_skip`]) expect(table[key], key).toBeTruthy()
    expect(help).toContain("useAction(app, 'finishSetup')")
    expect(help).toContain("t('setupOpen')")
  })

  it('starts the setup with the people in HR Core, and says where to add them, since no link reaches another app', () => {
    const steps = [...settings.matchAll(/step\('([A-Za-z]+)'/g)].map((m) => m[1]!)
    expect(steps[0]).toBe('people')
    expect(settings).toContain("step('people', '/settings/connections', people === true, 'setup_people_where')")
    expect((en as Record<string, string>).setup_people_where).toContain('App Store')
  })

  it('shows HR why the overview, the HR desk with the balances and the calendar are empty while HR Core has no people', () => {
    for (const page of [mine, hrDesk, calendar]) {
      expect(page).toContain('usePeopleReady(')
      expect(page).toContain('<NoPeople />')
    }
    expect(hrDesk).toMatch(/if \(people === false\) return <Page[^\n]*<NoPeople \/>/)
    expect(help).toMatch(/export function NoPeople[\s\S]*t\('noPeople'\)[\s\S]*t\('noPeopleHow'\)/)
  })
})
