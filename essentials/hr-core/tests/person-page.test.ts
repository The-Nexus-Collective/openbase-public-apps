import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The person page in German and Polish (OPEN-229): every row, title and line
 * the shell would draw is recorded from the props the page passes, since the
 * shell's components set them in the browser only.
 */
const shell = vi.hoisted(() => ({ locale: 'de-DE', drawn: [] as { name: string; props: Record<string, unknown> }[] }))

vi.mock('@openbase/app-sdk/ui', async (original) => {
  const real = await original<Record<string, unknown>>()
  const drawn = (name: string) =>
    function Drawn(props: Record<string, unknown> & { children?: ReactNode }) {
      shell.drawn.push({ name, props })
      return createElement('x-' + name.toLowerCase(), null, props.children)
    }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(real)) out[k] = /^[A-Z]/.test(k) && (typeof v === 'function' || typeof v === 'object') ? drawn(k) : v
  out.useShellContext = () => ({ locale: shell.locale })
  return out
})

vi.mock('@openbase/app-sdk/react', async (original) => {
  const real = await original<Record<string, unknown>>()
  const idle = { data: null, items: [], fields: [], loading: false, error: null, run: async () => ({}), access: { isAdmin: true, roles: ['hr'] } }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(real)) out[k] = k.startsWith('use') ? () => idle : v
  return out
})

const { DetailsView, EmploymentFields, HistoryView, OverviewView, TimeView } = await import('../src/pages/person')

const at = (day: string) => `${day}T09:00:00.000Z`
const employment = {
  id: 'e1', employee: 'p1', legalEntity: 'l1', legalEntityName: 'Bursztyn sp. z o.o.', legalEntityCountry: 'PL', state: 'active', relationship: 'employee',
  personnelNumber: '17', startDate: '2025-03-01', seniorityDate: '2024-01-01', leaveSeniorityFrom: '2016-09-01', probationEndDate: '2025-05-31', probationOutcome: 'passed',
  contractEndDate: '2027-02-28', exitDate: null, jobTitle: 'Analityczka', teamName: 'Rozwój', locationName: 'Kraków', managerName: 'Jakub Kłos',
  assignments: [{ id: 'a1', employment: 'e1', validFrom: '2025-03-01', jobTitle: 'Analityczka', teamName: 'Rozwój' }],
  workingTimes: [{ id: 'w1', employment: 'e1', validFrom: '2025-03-01', validTo: null, kind: 'fixed', hoursMon: 8, hoursTue: 8, hoursWed: 8, hoursThu: 8, hoursFri: 8, hoursSat: 0, hoursSun: 0, weeklyHours: 40, daysPerWeek: 5, fte: 1, weeks: 1, leaveEntitlement: 26, statutoryLeave: 20 }],
  costShares: [], warnings: [], hr: true, exits: true, masked: [], createdAt: at('2025-02-01'), updatedAt: at('2025-02-01'), version: 1,
}
const overview = {
  person: { id: 'p1', name: 'Priya Nair', firstName: 'Priya', lastName: 'Nair', state: 'active', workEmail: 'priya@example.org', createdAt: at('2025-02-01'), updatedAt: at('2025-02-01'), version: 1 },
  hr: true, self: false, current: 'e1', employments: [employment],
  details: {
    id: 'd1', employee: 'p1', dateOfBirth: '1994-07-12', nationality: 'IN', birthCountry: 'IN', birthPlace: 'Kochi', privateAddress: 'ul. Długa 5', privatePostalCode: '31-147', privateCity: 'Kraków', privateCountry: 'PL',
    workPermit: 'Zezwolenie typu A', workPermitValidUntil: '2027-02-15', disabilityValidUntil: '2028-01-31', disabilitySince: '2023-01-31', masked: [], createdAt: at('2025-02-01'), updatedAt: at('2025-02-01'), version: 1,
  },
  detailsVisible: true, payVisible: false, payChanges: [], canDelete: false, canNotes: true, reports: [], peers: [], timeZone: 'Europe/Warsaw',
  changes: [{ id: 'c1', employee: 'p1', kind: 'address', validFrom: '2027-04-01', applied: false, city: 'Gdańsk', country: 'PL', createdAt: at('2026-12-01') }],
  notes: [],
}

/**
 * Every string the page hands the shell to show, with the select values read as their option labels. Left out: the
 * app and the records handed to the shell's own components (custom fields, the audit log) and a date field's value, which the
 * browser's date input shows in the reader's format.
 */
function shownTexts(html: string): string[] {
  const texts = [html.replace(/<[^>]+>/g, ' ')]
  const walk = (key: string, v: unknown) => {
    if (typeof v === 'string' && !['type', 'icon', 'tone', 'variant', 'size', 'id', 'path', 'app', 'collection', 'href'].includes(key)) texts.push(v)
    else if (Array.isArray(v)) v.forEach((x) => walk(key, x))
    else if (v && typeof v === 'object' && !('$$typeof' in v)) for (const [k, x] of Object.entries(v)) walk(k, x)
  }
  for (const { name, props } of shell.drawn) {
    const select = props.type === 'select' || props.type === 'multi-select' || name === 'Select'
    const input = name === 'TextField' && props.type === 'date'
    for (const [k, v] of Object.entries(props)) if (!['children', 'options', 'record', 'app'].includes(k) && !((select || input) && k === 'value')) walk(k, v)
    if (select) {
      const option = (props.options as { value: string; label: string }[] | undefined)?.find((o) => o.value === props.value)
      if (option) texts.push(option.label)
    }
  }
  return texts
}

const views = (hr: boolean) => {
  const data = { ...overview, hr, self: !hr }
  return [
    createElement(OverviewView, { data: data as never, current: employment as never, onExit: () => {} }),
    createElement(EmploymentFields, { employment: employment as never, hr }),
    createElement(TimeView, { data: data as never, onChange: () => {} }),
    createElement(DetailsView, { data: data as never }),
    createElement(HistoryView, { data: data as never, current: employment as never }),
  ]
}

describe('the person page in the reader’s language (OPEN-229)', () => {
  beforeEach(() => {
    shell.drawn.length = 0
  })

  it.each([
    ['de-DE', '15.02.2027', 'Indien'],
    ['pl-PL', '15 lut 2027', 'Indie'],
  ])('%s: no day as stored and no bare country code, for HR who edits and for the person who reads', (locale, permit, india) => {
    shell.locale = locale
    for (const hr of [true, false]) {
      shell.drawn.length = 0
      const texts = shownTexts(views(hr).map((v) => renderToString(v)).join(' '))
      const all = texts.join(' | ')
      expect(all.match(/\b\d{4}-\d{2}-\d{2}\b/g), `${locale} hr=${hr}`).toBeNull()
      // The fixture's countries, IN and PL, never show as their code ("HR" on the page is the word, not Croatia).
      expect(texts.filter((x) => /\b(IN|PL)\b/.test(x)), `${locale} hr=${hr}`).toEqual([])
      expect(all).toContain(permit)
      expect(all).toContain(india)
    }
  })
})
