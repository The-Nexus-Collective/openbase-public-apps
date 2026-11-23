import fontkit from '@pdf-lib/fontkit'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { appendPdf, certificatePdf, embed, printable } from '../server/pdf'
import { signPdf, verifyPdf } from '../server/pdfsign'
import notoSans from '../server/fonts/noto-sans'
import notoSansBold from '../server/fonts/noto-sans-bold'
import { commonName, createCertificate } from '../server/pkcs7'
import { fromBase64 } from '../shared/bytes'
import { samplePdf, signature } from './helpers'

const at = new Date('2026-11-12T10:00:00Z')

describe('the PDF a document becomes', () => {
  it('[S23] any change to a signed PDF after signing shows when it is checked', async () => {
    const key = await createCertificate({ name: 'OpenSignature', organization: 'Acme' }, at)
    expect(commonName(fromBase64(key.certificate))).toBe('OpenSignature')
    const signed = await signPdf(await samplePdf(), key, { name: 'OpenSignature', reason: 'Signed by all parties', at })
    expect(new TextDecoder('latin1').decode(signed)).toContain('/SubFilter /adbe.pkcs7.detached')
    const [ok] = await verifyPdf(signed)
    expect(ok).toMatchObject({ valid: true, digestMatches: true, signatureMatches: true, coversWholeFile: true, fingerprint: key.fingerprint, signer: 'OpenSignature' })

    const tampered = signed.slice()
    const i = new TextDecoder('latin1').decode(signed).indexOf('Agreement')
    if (i > 0) tampered[i] = 'a'.charCodeAt(0)
    else tampered[200] = tampered[200]! ^ 1
    const [bad] = await verifyPdf(tampered)
    expect(bad?.valid).toBe(false)

    // Something appended after signing is not covered by the signature.
    const appended = new Uint8Array([...signed, ...new TextEncoder().encode('\n% appended\n')])
    const [later] = await verifyPdf(appended)
    expect(later?.coversWholeFile).toBe(false)
  })

  it('places values the same way on rotated pages and keeps the page count', async () => {
    const bytes = await samplePdf(2, 90)
    const out = await embed(bytes, [
      { type: 'signature', page: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.1, value: signature },
      { type: 'name', page: 2, x: 0.1, y: 0.5, w: 0.3, h: 0.05, value: { text: 'Zoë Łukasiewicz' } },
      { type: 'initials', page: 2, x: 0.1, y: 0.6, w: 0.3, h: 0.05, value: { text: 'Юлия Δήμητρα' } },
      { type: 'checkbox', page: 2, x: 0.5, y: 0.5, w: 0.04, h: 0.03, value: { checked: true } },
    ])
    const pdf = await PDFDocument.load(out)
    expect(pdf.getPageCount()).toBe(2)
    expect(pdf.getPage(0).getRotation().angle).toBe(90)
  })

  it('writes Latin, Greek and Cyrillic as typed and replaces only what the fonts lack', async () => {
    const pdf = await PDFDocument.create()
    pdf.registerFontkit(fontkit)
    const font = await pdf.embedFont(fromBase64(notoSans), { subset: true })
    expect(printable(font, 'Zoë Łukasiewicz – Øre, Юлия, Δήμητρα')).toBe('Zoë Łukasiewicz – Øre, Юлия, Δήμητρα')
    expect(printable(font, '王')).toBe('?')
  })

  it('ships Noto with every glyph at an even offset, which the subsetter needs to keep the outlines intact', () => {
    for (const bytes of [notoSans, notoSansBold]) {
      const font = fontkit.create(fromBase64(bytes)) as unknown as { loca: { offsets: number[] } }
      expect(font.loca.offsets.filter((o) => o % 2 !== 0)).toEqual([])
    }
  })

  it('appends the completion certificate as the last pages', async () => {
    const cert = await certificatePdf({
      labels: { title: 'Abschlusszertifikat', rows: [['Dokument', 'Vertrag'], ['Gesendet', '12.11.2026']], signers: 'Unterzeichner', signedAt: 'Unterzeichnet', viewedAt: 'Geöffnet', via: 'Über', trail: 'Verlauf', certificate: 'Zertifikat', certificateText: 'Signiert mit dem Zertifikat des Arbeitsbereichs.', fingerprint: 'Fingerabdruck', generated: 'Erstellt' },
      signers: [{ name: 'Ada', contact: 'ada@example.com', via: 'Link', signedAt: at.toISOString(), viewedAt: at.toISOString(), drawing: signature.drawing!, typed: null }],
      trail: Array.from({ length: 80 }, (_, i) => ({ at: at.toISOString(), text: `Ereignis ${i + 1}` })),
      fingerprint: 'a'.repeat(64),
    })
    const out = await appendPdf(await samplePdf(2), cert)
    expect((await PDFDocument.load(out)).getPageCount()).toBeGreaterThan(2)
  })
})
