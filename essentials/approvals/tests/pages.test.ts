import { describe, expect, it } from 'vitest'
import main from '../src/main.tsx?raw'
import policies from '../src/pages/policies.tsx?raw'
import roles from '../src/pages/roles.tsx?raw'
import settings from '../src/pages/settings.tsx?raw'

describe('Approvals’ pages: structure and help (UI review 2026-12-09)', () => {
  it('has one Settings page, in the navigation only for approval admins', () => {
    expect(main).toMatch(/'\/settings': \{[^}]*nav: false/)
    expect(main).toMatch(/items: admin \?/)
    for (const path of ['/policies', '/roles', '/apps']) expect(main).toMatch(new RegExp(`'${path}': \\{[^}]*SettingsPage params=\\{\\{ area:`))
  })

  it('puts policies and roles first and the apps that may ask last', () => {
    expect(settings).toContain("const AREAS = ['policies', 'roles', 'apps'] as const")
  })

  it('lists each app once, allowed or not in a column', () => {
    expect(roles).not.toContain('<Switch')
    expect(roles).toMatch(/key: 'allowed'[^}]*editor: \{ type: 'checkbox' \}/)
  })

  it('names roles and people of a step once each, not as repeated checkbox lists', () => {
    expect(policies).not.toContain('RolePicker')
    expect(policies).not.toContain('<Checkbox')
  })
})
