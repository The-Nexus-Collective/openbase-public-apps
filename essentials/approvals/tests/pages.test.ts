import { describe, expect, it } from 'vitest'
import main from '../src/main.tsx?raw'
import policies from '../src/pages/policies.tsx?raw'
import roles from '../src/pages/roles.tsx?raw'
import delegations from '../src/pages/delegations.tsx?raw'
import settings from '../src/pages/settings.tsx?raw'
import setup from '../src/setup.tsx?raw'
import en from '../strings/en.json'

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

  it('shows the setup checklist of HR Time until an approval admin marks it done for everyone (UI review 2026-12-10)', () => {
    expect(settings).toContain('<SetupChecklist')
    expect(settings).not.toContain('prefs')
    expect(setup).toContain("finish.run({ done: true })")
    for (const key of ['setup_${s.id}_need', 'setup_${s.id}_skip', 'setupOpen']) expect(setup).toContain(key)
  })

  it('offers kinds and conditions as choices by name, never as typed words (OPEN-267 #23)', () => {
    expect(policies).not.toMatch(/<TextField label=\{t\('kind'\)\}/)
    expect(policies).not.toMatch(/<TextField label=\{t\('attribute'\)\}/)
    expect(policies).toMatch(/<Select label=\{t\('kind'\)\}/)
    expect(policies).toMatch(/<Select label=\{t\('attribute'\)\}/)
    // "Always" is the option with the value '' (SDK 1.172, OPEN-267 #30), not a stand-in value.
    expect(policies).toContain("{ value: '', label: t('always') }")
  })

  it('says where to add people in HR Core, since no link reaches another app or the App Store', () => {
    expect(setup).toContain("s.id === 'people' ? setWhere(true)")
    expect(setup).toContain("description={t('setup_people_where')}")
    for (const place of ['People', 'Import', 'App access', 'App Store']) expect(en.setup_people_where).toContain(place)
  })

  it('asks before deleting or ending, and says what follows', () => {
    expect(policies).toContain("t('deletePolicyText')")
    expect(roles).toContain("t('deleteRoleText')")
    expect(delegations).toContain("t('endTitle')")
  })
})
