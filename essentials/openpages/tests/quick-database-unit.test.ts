import { describe, expect, it } from 'vitest'
import { stringsFor } from '../src/i18n'
import { planFor } from '../src/pages/quick-database'

const t = stringsFor('en')

describe('the plan of a database from the slash menu', () => {
  it('starts a board grouped by a status, and a calendar or timeline placed by a date', () => {
    const board = planFor(t, { type: 'board' })
    expect(board.setup!.properties.map((p) => p.type)).toEqual(['status'])
    expect(board.setup!.views).toEqual([{ name: t.viewBoard, type: 'board', by: board.setup!.properties[0]!.name }])
    for (const type of ['calendar', 'timeline'] as const) expect(planFor(t, { type }).setup).toEqual({ properties: [{ name: t.setupDate, type: 'date' }], views: [{ name: t[type === 'calendar' ? 'viewCalendar' : 'viewTimeline'], type, by: t.setupDate }] })
  })

  it('starts a table, list or gallery with tags, a chart of the chosen kind over a status, and a form with tags', () => {
    expect(planFor(t, { type: 'gallery' }).setup).toEqual({ properties: [{ name: t.tagsProperty, type: 'multi' }], views: [{ name: t.viewGallery, type: 'gallery' }] })
    const chart = planFor(t, { type: 'chart', chart: 'bar' })
    expect(chart.setup!.properties.map((p) => p.type)).toEqual(['status'])
    expect(chart.then).toEqual({ type: 'chart', name: t.viewChart, chart: { kind: 'bar' } })
    expect(planFor(t, { type: 'chart' }).then!.chart).toEqual({ kind: 'column' })
    expect(planFor(t, { type: 'form' })).toEqual({ tags: t.tagsProperty, then: { type: 'form', name: t.viewForm } })
  })
})
