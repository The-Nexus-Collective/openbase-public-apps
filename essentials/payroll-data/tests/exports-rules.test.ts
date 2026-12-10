import { describe, expect, it } from 'vitest'
import { areaCsv, exportFileName, lodasFile, monthHtml, READABLE_PARTS, readableCsv, reportCsv, splitStreet, type ExportPerson, type Mapping } from '../shared/exports'
import { csvFormat } from '../shared/table-csv'
import { exportWords } from '../shared/export-words'
import { strings } from '../shared/strings'
import type { Figures } from '../shared/close'

const figures = (over: Partial<Figures> = {}): Figures => ({
  job: { startDate: '2020-01-01', exitDate: null, relationship: 'employee', costCenter: '100', costShares: ['100=60', '200=40'] },
  master: { tax: { taxId: '86095742719', taxClass: '1' }, insurance: { svNumber: '65170839J003', personGroup: '101', contributionGroup: '1111' }, bank: { iban: 'DE89370400440532013000' }, category: { category: 'de.regular' } },
  base: { validFrom: '2026-01-01', validTo: null, amount: { amount: 3100, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 },
  monthlyBase: { amount: 3100, currency: 'EUR' },
  components: [{ kind: 'allowance', name: 'Travel', amount: { amount: 50, currency: 'EUR' }, recurrence: 'monthly', validFrom: null, validTo: null }],
  prorated: null,
  absences: [{ absence: 'a1', type: 'sick', category: 'sick', unit: 'days', startDate: '2026-10-05', endDate: '2026-10-07', half: 'none', from: '2026-10-05', to: '2026-10-07', calendarDays: 3, days: 3, hours: 24, amount: 0, certificate: 'received', certificateKind: 'eau', followsIllness: null, counters: [] }],
  time: { month: '2026-09', state: 'closed', workedHours: 168, overtimeHours: 4 },
  timeMonth: '2026-09',
  exit: null,
  personal: { firstName: 'Emil', lastName: 'Employee', dateOfBirth: '1990-04-02', street: 'Hauptstraße 12a', postalCode: '10115', city: 'Berlin', nationality: 'DE' },
  answers: { a1: { thirdParty: true } },
  holidayHours: null,
  hoursOverride: null,
  ...over,
})

const person = (over: Partial<ExportPerson> = {}): ExportPerson => ({ employment: 'e1', name: 'Emil Employee', personnelNumber: '1001', figures: figures(), checks: [], blocked: false, corrections: [], ...over })

const HEADER = ['no', 'name', 'part', 'field', 'value', 'currency', 'month', 'source']
const en = exportWords(strings.for('en'))
const de = exportWords(strings.for('de'))

describe('the export files (P9, section 10)', () => {
  it('[S51] the readable file names every value’s source, in the parts and order the legal entity chose, in the reader’s words', () => {
    const csv = readableCsv([person()], '2026-10', HEADER, en)
    expect(csv.startsWith('\ufeffno;name;part;field;value;currency;month;source')).toBe(true)
    expect(csv).toContain('1001;Emil Employee;Pay;Base pay (monthly);3100;EUR;October 2026;HR Core, pay from Jan 1, 2026')
    expect(csv).toContain('1001;Emil Employee;Hours;Overtime hours;4;;September 2026;HR Time')
    expect(csv).toContain('1001;Emil Employee;Absences;sick, Oct 5, 2026 – Oct 7, 2026: ')
    const withBalance = readableCsv([person({ figures: figures({ balance: { unit: 'days', on: '2026-10-31', available: 12, taken: 18, left: 12 } }) })], '2026-10', HEADER, en)
    expect(withBalance).toContain(';Absences;Leave left;12 days;;October 2026;HR Leave, balance on Oct 31, 2026')
    const onlyPay = readableCsv([person()], '2026-10', HEADER, en, ['pay'])
    expect(onlyPay).not.toContain(';Master data;')
    expect(onlyPay).toContain(';Pay;Allowance: Travel;50;EUR;')
    // No key and no contract name reaches the reader, in any language.
    const german = readableCsv([person()], '2026-10', HEADER, de)
    expect(german).toContain(';Steuer: Steuer-ID;')
    for (const file of [csv, german]) expect(file).not.toMatch(/@1|base\.month|tax\.taxId|overtimeHours|2026-10;/)
  })

  it('[S52] the documented CSV per area: people with every field as a column, absences, hours and pay with corrections marked by month', () => {
    const corrected = person({ corrections: [{ month: '2026-09', part: 'pay', field: 'base', before: '3000 EUR/month', after: '3100 EUR/month' }] })
    const people = areaCsv('people', [corrected], '2026-10').split('\r\n')
    expect(people[0]).toContain('personnel_number;name;employment;start_date;exit_date;relationship;cost_center;category;held_back;exit_type;exit_code;cost_shares')
    expect(people[0]).toContain('tax.taxId')
    expect(people[1]).toContain('1001;Emil Employee;e1;2020-01-01;;employee;100;de.regular;no;;;100=60 200=40')
    // Polish codes come from the mapping: the RSA code of an absence, the ZUS code of an exit, flags per component.
    const pl = areaCsv('pay', [corrected], '2026-10', [{ table: 'wage-type', source: 'component:allowance', target: '310', options: { inBase: true, variable: false } }])
    expect(pl).toContain(';component;allowance;Travel;50;EUR;;monthly;;;310;inBase')
    expect(areaCsv('absences', [corrected], '2026-10', [{ table: 'absence-key', source: 'absence:sick', target: '331' }])).toMatch(/;331\r\n/)
    const leaver = person({ figures: figures({ job: { startDate: '2020-01-01', exitDate: '2026-10-31', relationship: 'employee', costCenter: null, exitType: 'resignation' } }) })
    expect(areaCsv('people', [leaver], '2026-10', [{ table: 'exit-code', source: 'exit:resignation', target: '100' }])).toContain(';resignation;100')
    expect(areaCsv('absences', [corrected], '2026-10')).toContain('1001;Emil Employee;2026-10;a1;sick;sick;2026-10-05;2026-10-07;none;2026-10-05;2026-10-07;3;3;24;days;received;')
    expect(areaCsv('hours', [corrected], '2026-10')).toContain('1001;Emil Employee;2026-09;closed;workedHours;168;time-month@1')
    expect(areaCsv('pay', [corrected], '2026-10')).toContain('1001;Emil Employee;2026-09;correction;pay;base;;;;;3000 EUR/month;3100 EUR/month')
  })

  it('[S88] the readable file and the report follow the reader’s spreadsheet; the documented files keep their format; nothing in them runs as a formula', () => {
    const english = readableCsv([person()], '2026-10', HEADER, en, READABLE_PARTS, csvFormat('en'))
    expect(english.startsWith('\ufeffno,name,part,field,value,currency,month,source\r\n')).toBe(true)
    expect(english).toContain('1001,Emil Employee,Pay,Base pay (monthly),3100,EUR,October 2026,"HR Core, pay from Jan 1, 2026"')
    const german = readableCsv([person()], '2026-10', HEADER, de, READABLE_PARTS, csvFormat('de'))
    expect(german.split('\r\n')[0]).toBe('\ufeffno;name;part;field;value;currency;month;source')
    const report = reportCsv([{ personnelNumber: '1001', name: '=cmd', level: 'warning', code: 'export.unmapped', data: {} }], ['no', 'name', 'level', 'note'], () => 'Not mapped, yet', csvFormat('en'))
    expect(report).toBe('\ufeffno,name,level,note\r\n1001,\'=cmd,warning,"Not mapped, yet"\r\n')
    // The documented files read the same for every reader, and a name that starts like a formula stays text there too.
    const formula = person({ name: '+SUM(A1)' })
    expect(areaCsv('hours', [formula], '2026-10')).toContain("1001;'+SUM(A1);2026-09;closed;workedHours;168;time-month@1")
  })

  it('[S53] the DATEV LODAS file: master data, bookings under mapped wage types, absences under keys, and a report of what was not sent', () => {
    const mappings: Mapping[] = [
      { table: 'wage-type', source: 'base', target: '2000' },
      { table: 'wage-type', source: 'time:overtimeHours', target: '2100' },
      { table: 'absence-key', source: 'absence:sick', target: 'K' },
      { table: 'cost-centre', source: 'cost:100', target: '4711' },
      { table: 'nationality', source: 'nationality:DE', target: '000' },
    ]
    const people = [
      person(),
      person({ employment: 'e2', name: 'Bo Blocked', personnelNumber: '1002', blocked: true }),
      person({ employment: 'e3', name: 'Ann Number', personnelNumber: 'A-7' }),
      person({ employment: 'e4', name: 'Liz Long', personnelNumber: '1004', figures: figures({ personal: { firstName: 'Liz', lastName: 'Wolfeschlegelsteinhausenbergerdorff' } }) }),
      person({ employment: 'e5', name: 'Max Markt', personnelNumber: '1005', figures: figures({ personal: { firstName: 'Max', lastName: 'Markt', title: 'Dr.', namePrefix: 'von', nameSuffix: 'Freiherr', birthName: 'Klein', street: 'Am Markt' } }) }),
    ]
    const { text, report } = lodasFile({ people, month: '2026-10', employer: { advisorNumber: '1234567', clientNumber: '12345' }, mappings })
    expect(text).toContain('BeraterNr=1234567')
    expect(text).toContain('MandantenNr=12345')
    expect(text).toContain('Datumsangaben=TTMMJJJJ')
    expect(text).toContain('10;1001;"Employee";"Emil";;;;"Employee";;02041990;01012020;;"Hauptstraße";"12a";"10115";"Berlin";"000";"65170839J003";"86095742719";"1";;"101";"1";"1";"1";"1";;"DE89370400440532013000";;"4711"')
    expect(text).toContain('20;01102026;1001;2000;3100,00;"4711"')
    expect(text).toContain('20;01092026;1001;2100;4,00;"4711"')
    expect(text).toContain('21;01102026;1001;05102026;07102026;K')
    // Empty fields are never sent as a space, which would overwrite in LODAS.
    expect(text).not.toMatch(/;" ";/)
    expect(text).not.toContain('1002;')
    expect(text).toContain('10;1005;"Markt";"Max";"Dr.";"von";"Freiherr";"Klein";')
    expect(report).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ personnelNumber: '1001', code: 'export.unmapped', data: { source: 'component:allowance:Travel' } }),
        expect.objectContaining({ personnelNumber: '1002', code: 'export.held-back', level: 'error' }),
        expect.objectContaining({ personnelNumber: 'A-7', code: 'export.no-number', level: 'error' }),
        expect.objectContaining({ personnelNumber: '1004', code: 'export.too-long', data: { field: 'lastName', max: 30 } }),
        expect.objectContaining({ personnelNumber: '1005', code: 'export.no-house-number', level: 'warning' }),
      ]),
    )
    // A number used twice sends neither person.
    const twice = lodasFile({ people: [person(), person({ employment: 'e9', name: 'Twin' })], month: '2026-10', employer: { advisorNumber: '1', clientNumber: '1' }, mappings })
    expect(twice.report.filter((r) => r.code === 'export.duplicate-number')).toHaveLength(2)
  })

  it('[S54] the month file is one readable page per legal entity and month, its text escaped', () => {
    const html = monthHtml([person({ name: 'Emil <b>Employee</b>', corrections: [{ month: '2026-09', part: 'pay', field: 'base', before: 1, after: 2 }] })], '2026-10', {
      title: 'Acme: payroll for 2026-10',
      status: 'Final',
      labels: { person: 'Name', number: 'No.', master: 'Master data', pay: 'Pay', absences: 'Absences', hours: 'Hours', corrections: 'Corrections', heldBack: 'Held back', notes: 'Checklist', leaveBalance: 'Leave left' },
      money: (a, c) => `${a} ${c}`,
      words: en,
    }, 'en')
    expect(html).toContain('<h1>Acme: payroll for 2026-10</h1>')
    expect(html).toContain('Emil &lt;b&gt;Employee&lt;/b&gt;')
    expect(html).toContain('<th>Base pay (monthly)</th><td>3100 EUR</td>')
    expect(html).toContain('<th>Tax: Tax ID</th>')
    expect(html).not.toMatch(/personal\.|tax\.taxId|base \(month\)/)
    expect(html).toContain('<h3>Corrections</h3>')
    expect(exportFileName({ name: 'Lindenhof Demo GmbH', month: 'November 2026', what: 'Personen', draft: 'Entwurf' }, 'csv')).toBe('Lindenhof Demo GmbH, November 2026, Personen (Entwurf).csv')
    expect(exportFileName({ name: 'A/B: C', month: 'listopad 2026', what: 'Raport' }, 'csv')).toBe('A-B- C, listopad 2026, Raport.csv')
    expect(splitStreet('Hauptstraße 12a')).toEqual({ street: 'Hauptstraße', houseNumber: '12a' })
    expect(splitStreet('ul. Marszałkowska 10/12')).toEqual({ street: 'ul. Marszałkowska', houseNumber: '10/12' })
  })
})
