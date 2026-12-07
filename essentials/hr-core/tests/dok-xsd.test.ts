import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dokXml } from '../shared/dok'

/**
 * The ministry's specification of § 13 ust. 4 of the regulation on employee
 * documentation, aktaPracownicze.xsd 6.0 (31.07.2023), as published on gov.pl
 * ("Specyfikacja techniczna, o której mowa w § 13 ust. 4 rozporządzenia MRPiPS
 * z dnia 10 grudnia 2018 r. w sprawie dokumentacji pracowniczej"). An official
 * material, kept unchanged. Checked with xmllint where it is installed.
 */
const XSD = fileURLToPath(new URL('./fixtures/aktaPracownicze.xsd', import.meta.url))
const xmllint = spawnSync('xmllint', ['--version']).status === 0

const KINDS = ['A', 'A1', 'Bb', 'B2z', 'Cd', 'C1g', 'D1', 'D12', 'E1a', 'E2d', '6pkt1a', '6pkt1d', '6pkt2', '6pkt3', '6pkt4']

describe('the XML metadata of a Polish file against the ministry’s XSD', () => {
  it.skipIf(!xmllint)('[S275] every kind, with a PESEL or an identity document, gives metadata valid against aktaPracownicze.xsd 6.0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dok-'))
    try {
      const employee = { firstName: 'Anna Maria', lastName: 'Kowalska-Nowak', pesel: '44051401359', idDocument: null }
      const files = KINDS.map((kind, i) => {
        const path = join(dir, `${i}.xml`)
        writeFileSync(path, dokXml({ file: 'P-0042', exportedOn: '2026-12-07', employer: 'Firma & Syn <sp. z o.o.>', employee, document: { id: `doc-${i}`, date: '2026-01-02', title: 'Umowa "o pracę"', kind } }))
        return path
      })
      const passport = join(dir, 'passport.xml')
      writeFileSync(passport, dokXml({ file: 'P-1', exportedOn: '2026-12-07', employer: 'X', employee: { ...employee, pesel: null, idDocument: { type: 'paszport', number: 'AB 123456' } }, document: { id: 'd', date: '2026-01-02', title: 't', kind: 'Bb' } }))
      const run = spawnSync('xmllint', ['--noout', '--schema', XSD, ...files, passport], { encoding: 'utf8' })
      expect(run.stderr.trim().split('\n').filter((l: string) => !l.endsWith(' validates'))).toEqual([])
      expect(run.status).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
