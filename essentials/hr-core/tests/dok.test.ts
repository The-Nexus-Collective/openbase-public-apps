import { describe, expect, it } from 'vitest'
import { dokXml, kindCode, kindFits, kindOf } from '../shared/dok'
import { as, day, hire, hr, settle, unique } from './helpers'

type Doc = { id: string; part: string | null; kind: string | null }
type DokSet = { exportedOn: string; employer: string; documents: { document: string; kind: string; name: string; xml: string }[] }
type Category = { id: string; system: string | null }

const upload = (text: string, name = 'scan.pdf') => hr.files.upload(new Blob([text], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name })

describe('the export of a Polish file as the regulation on employee documentation says', () => {
  it('[S275] each document of a Polish file has a kind as the regulation codes it, and HR exports the file or some parts with the XML metadata of the ministry’s specification', async () => {
    expect(kindFits('Bb', 'b')).toBe(true)
    expect(kindFits('B', 'b')).toBe(false)
    expect(kindFits('Ch', 'c')).toBe(false)
    expect(kindFits('D', 'd')).toBe(false)
    expect(kindFits('E1a', 'e')).toBe(true)
    expect(kindFits('6pkt3', null)).toBe(true)
    expect(kindCode('d', null, null)).toBe('D1')
    expect(kindCode('b', 2, 'z')).toBe('B2z')
    expect(kindOf({ part: 'b' }, 'contract')).toBe('Bb')
    expect(kindOf({ part: 'c' }, 'contract')).toBeNull()
    expect(kindOf({ part: 'a' }, 'other')).toBe('A')
    expect(kindOf({ part: null }, 'payroll')).toBe('6pkt3')
    expect(kindOf({ part: 'b', kind: 'Bz' }, 'contract')).toBe('Bz')

    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Akta'), legalForm: 'sp. z o.o.', country: 'PL' })
    const made = await hire({ firstName: 'Anna', lastName: unique('Eksport'), legalEntity: entity.id, startDate: day(-400), personnelNumber: unique('P') })
    await settle()
    const categories = (await hr.action<{ categories: Category[] }>('documentCategoryList', {})).categories
    const of = (system: string) => categories.find((c) => c.system === system)!.id
    const contract = await hr.action<Doc>('addDocument', { employee: made.employee, category: of('contract'), title: 'Umowa o pracę', date: day(-400), file: await upload('%PDF contract') })
    expect(contract).toMatchObject({ part: 'b', kind: null })
    const letter = await hr.action<Doc>('addDocument', { employee: made.employee, category: of('correspondence'), title: 'Praca zdalna', date: day(-200), file: await upload('%PDF remote', 'zdalna.pdf') })
    await expect(hr.action('updateDocument', { document: letter.id, kind: 'Ca' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePersonalDetails', { employee: made.employee, nationalId: '44051401359' })).resolves.toBeTruthy()

    // A letter in part B says nothing of its kind by itself: the export names it until HR does.
    await expect(hr.action('dokExport', { employee: made.employee })).rejects.toMatchObject({ status: 409 })
    expect(await hr.action<Doc>('updateDocument', { document: letter.id, kind: 'Bw' })).toMatchObject({ kind: 'Bw' })
    const set = await hr.action<DokSet>('dokExport', { employee: made.employee })
    expect(set.employer).toMatch(/Akta .* sp\. z o\.o\./)
    expect(set.documents.map((d) => d.kind)).toEqual(['Bb', 'Bw'])
    const [first] = set.documents
    expect(first!.name).toMatch(/^Bb_.*\.pdf$/)
    expect(first!.xml).toContain('<dokumentacjaPracownicza xmlns="http://www.mc.gov.pl/standardy/mc">')
    expect(first!.xml).toContain('<PESEL>44051401359</PESEL>')
    expect(first!.xml).toContain(`<identyfikatorDokumentu>${contract.id}</identyfikatorDokumentu>`)
    expect(first!.xml).toContain('<rodzajDokumentu><czescB>Bb</czescB></rodzajDokumentu>')
    expect(first!.xml).toContain(`<dataEksportu>${set.exportedOn}</dataEksportu>`)

    // Moving a document to another part drops a kind that no longer fits.
    expect(await hr.action<Doc>('updateDocument', { document: letter.id, part: 'c' })).toMatchObject({ part: 'c', kind: null })
    await hr.action('updateDocument', { document: letter.id, kind: 'Ca' })
    expect((await hr.action<DokSet>('dokExport', { employee: made.employee, parts: ['c'] })).documents.map((d) => d.kind)).toEqual(['Ca'])

    // Without a PESEL an identity document stands in.
    await hr.action('savePersonalDetails', { employee: made.employee, nationalId: null })
    await expect(hr.action('dokExport', { employee: made.employee })).rejects.toMatchObject({ status: 409 })
    const passport = await hr.action<DokSet>('dokExport', { employee: made.employee, idType: 'paszport', idNumber: 'AB 123456' })
    expect(passport.documents[0]!.xml).toContain('<dokumentTozsamosci><rodzaj>paszport</rodzaj><numer>AB 123456</numer></dokumentTozsamosci>')

    expect(dokXml({ file: 'P1', exportedOn: '2026-12-07', employer: 'A & B', employee: { firstName: 'A', lastName: 'B', pesel: '44051401359', idDocument: null }, document: { id: 'x', date: '2026-01-01', title: 'Karta', kind: '6pkt3' } })).toContain(
      '<dokumentStosunekPracy><identyfikatorDokumentu>x</identyfikatorDokumentu><dataUtworzeniaDokumentu>2026-01-01</dataUtworzeniaDokumentu><opisDokumentu>Karta</opisDokumentu><stosunekPracyPodstawowy>6pkt3</stosunekPracyPodstawowy></dokumentStosunekPracy>',
    )

    const german = await hire({ firstName: 'Greta', lastName: unique('Export'), legalEntity: (await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Akte GmbH'), country: 'DE' })).id, startDate: day(-100) })
    await expect(hr.action('dokExport', { employee: german.employee })).rejects.toMatchObject({ status: 409 })
  })

  it('[S276] only HR of the person with the personal-details right exports a Polish file', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Tylko HR'), country: 'PL' })
    const made = await hire({ firstName: 'Ewa', lastName: unique('Tajna'), legalEntity: entity.id, startDate: day(-100) })
    await settle()
    for (const who of ['member', 'employee', 'colleague'] as const) {
      const refused = await as(who).action('dokExport', { employee: made.employee, idType: 'paszport', idNumber: 'X1' }).then(() => null, (err: { status?: number }) => err.status)
      expect([403, 404]).toContain(refused)
    }
  })
})
