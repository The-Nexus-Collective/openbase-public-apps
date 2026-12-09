import { describe, expect, it } from 'vitest'
import main from '../src/main.tsx?raw'
import settings from '../src/pages/settings.tsx?raw'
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
    expect(settings).toContain("const AREAS = ['types', 'policies', 'hr', 'connections'] as const")
  })

  it('lists the types in one table, archived ones in the same table', () => {
    expect(settings).not.toContain('archivedTypes')
  })

  it('explains every term it offers help for, and every setup step', () => {
    const table = en as Record<string, string>
    for (const [, key] of settings.matchAll(/(?:text|why|title): '([A-Za-z_-]+)'/g)) expect(table[key!], key).toBeTruthy()
  })
})
