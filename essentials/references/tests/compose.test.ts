import { describe, expect, it } from 'vitest'
import { plan, type Draftable, type OwnModule } from '../server/compose'
import { PACKS } from '../rules/pack'
import { CHOICE_SECTIONS, GRADED } from '../shared/references'

const values = { name: 'Erik Example', start: '2020-02-01', end: '2027-03-31', jobTitle: 'Software Engineer', legalEntity: 'Acme GmbH' }
const ref = (r: Partial<Draftable> = {}): Draftable => ({ kind: 'final', type: 'qualified', template: 'employee', language: 'de', legalEntity: 'le-1', values, ...r })

describe('compose: a reference from its sections (OPEN-268)', () => {
  it('[S17] the pack fills every section in German and English, and every graded section has a module for every grade', () => {
    const pack = PACKS.DE!
    for (const language of ['de', 'en'] as const) {
      for (const section of CHOICE_SECTIONS) expect(pack.choices.some((c) => c.section === section && c.language === language), `${language} ${section}`).toBe(true)
      for (const kind of ['final', 'interim'] as const)
        for (const section of GRADED)
          for (const grade of [1, 2, 3, 4, 5])
            expect(pack.modules.filter((m) => m.category === section && m.grade === grade && m.language === language && (!m.kinds || m.kinds.includes(kind))), `${language} ${kind} ${section} ${grade}`).toHaveLength(1)
    }
    // Every pack module in one language has its twin in the other.
    const ids = (l: string) => pack.choices.filter((c) => c.language === l).map((c) => `${c.section}.${c.id}`).sort()
    expect(ids('en')).toEqual(ids('de'))
  })

  it('[S17] defaults: the opening for the template and kind, the tasks heading only with tasks, an interim reference’s occasion and closing', () => {
    const trainee = plan(ref({ template: 'trainee', duties: 'Lathe work' }), [], [])
    expect(trainee.text).toContain('zum Beruf Software Engineer ausgebildet')
    expect(trainee.text).toContain('Ziel, Inhalt und erworbene Fertigkeiten der Ausbildung:\nLathe work')
    const interim = plan(ref({ kind: 'interim', why: 'Ein neuer Vorgesetzter', type: 'simple' }), [], [])
    expect(interim.text).toContain('seit dem 1. Februar 2020')
    expect(interim.text).toContain('aus folgendem Anlass ausgestellt: Ein neuer Vorgesetzter.')
    expect(interim.text).toContain('Wir freuen uns auf die weitere Zusammenarbeit mit Erik Example.')
    expect(plan(ref(), [], []).text).not.toContain('Zu den Aufgaben')
  })

  it('[S17] an interim reference grades in the present tense, a final one in the past (OPEN-309)', () => {
    const grades = { expertise: 2, wayOfWorking: 2, results: 1, conduct: 2, leadership: 3 }
    const interim = plan(ref({ kind: 'interim', why: 'Wechsel der Führungskraft', leads: true, assessment: { grades, notes: {} } }), [], [])
    expect(interim.text).toContain('und setzt es sicher und erfolgreich ein.')
    expect(interim.text).toContain('Erik Example arbeitet stets selbstständig')
    expect(interim.text).toContain('Wir sind mit den Leistungen stets außerordentlich zufrieden.')
    expect(interim.text).toContain('Kundinnen und Kunden ist stets einwandfrei.')
    expect(interim.text).toContain('Erik Example führt das Team erfolgreich und ist anerkannt.')
    expect(interim.text).not.toMatch(/\b(setzte|arbeitete|erzielte|waren|war|führte)\b/)
    expect(interim.used).toContain(`de.results.1.interim.de@${PACKS.DE!.version}`)
    const english = plan(ref({ kind: 'interim', language: 'en', assessment: { grades, notes: {} } }), [], [])
    expect(english.text).toContain('Erik Example always achieves results of outstanding quality. We are always extremely satisfied with the work.')
    const final = plan(ref({ assessment: { grades, notes: {} } }), [], [])
    expect(final.text).toContain('Wir waren mit den Leistungen stets außerordentlich zufrieden.')
    expect(final.used).toContain(`de.results.1.de@${PACKS.DE!.version}`)
  })

  it('[S17] a grade below satisfactory is used as graded; a picked module that no longer exists is left out', () => {
    const out = plan(ref({ assessment: { grades: { results: 4 }, notes: { results: 'late' } }, choices: { closing: ['pack:gone', 'pack:thanksGood'] } }), [], [])
    expect(out.text).toContain('Wir waren mit den Leistungen zufrieden.')
    expect(out.text).toContain('Wir danken Erik Example für die gute Zusammenarbeit.')
    expect(out.missing).toEqual(['expertise', 'wayOfWorking', 'conduct'])
    expect(out.used.some((u) => u.includes('gone'))).toBe(false)
  })

  it('[S21] HR’s own modules from before the sections keep working: a graded one in its category, a graded closing as a closing to pick', () => {
    const legacy: OwnModule[] = [
      { id: 'm-conduct', version: 3, category: 'conduct', grade: 1, language: 'de', text: '{{name}} war bei allen geschätzt.' },
      { id: 'm-closing', version: 2, category: 'closing', grade: 2, language: 'de', text: 'Wir danken {{name}} und wünschen alles Gute.' },
    ]
    const r = ref({ assessment: { grades: { conduct: 1, closing: 2 }, notes: {} } })
    const out = plan(r, legacy, [])
    expect(out.text).toContain('Erik Example war bei allen geschätzt.')
    expect(out.text).toContain('Wir danken Erik Example und wünschen alles Gute.')
    expect(out.used).toEqual(expect.arrayContaining(['own:m-conduct@3', 'own:m-closing@2']))
    expect(out.sections.find((s) => s.key === 'closing')?.options.map((o) => o.id)).toContain('own:m-closing')
    // Without HR's own closing, the pack's closing for the old grade.
    expect(plan(r, [legacy[0]!], []).text).toContain('Wir bedauern das Ausscheiden von Erik Example, danken für die gute Zusammenarbeit')
  })

  it('[S19] own modules and sections of another legal entity, and archived ones, are not offered', () => {
    const own: OwnModule[] = [
      { id: 'a', version: 1, section: 'closing', language: 'de', text: 'A', legalEntity: 'le-2' },
      { id: 'b', version: 1, section: 'closing', language: 'de', text: 'B', archived: true },
      { id: 'c', version: 1, section: 'closing', language: 'en', text: 'C' },
      { id: 'd', version: 1, section: 'closing', language: 'de', text: 'D', legalEntity: 'le-1' },
    ]
    const sections = [
      { id: 'sec-other-entity', version: 1, name: 'X', after: 'tasks', legalEntity: 'le-2' },
      { id: 'sec-archived-one', version: 1, name: 'Y', after: 'tasks', archived: true },
    ]
    const out = plan(ref(), own, sections)
    expect(out.sections.find((s) => s.key === 'closing')?.options.filter((o) => o.own).map((o) => o.id)).toEqual(['own:d'])
    expect(out.sections.map((s) => s.key)).not.toContain('sec-other-entity')
    expect(out.sections.map((s) => s.key)).not.toContain('sec-archived-one')
  })
})
