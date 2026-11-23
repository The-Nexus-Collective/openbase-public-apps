import * as asn1js from 'asn1js'
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from 'pdf-lib'
import { signDetached, verifyDetached, type Verified } from './pkcs7'

/** Room for the CMS signature in the PDF: the certificate, the signed attributes and an RSA-2048 signature fit with plenty to spare. */
const SIGNATURE_BYTES = 8_192
const MARK = '**********'

export class SignPdfError extends Error {}

function latin1(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return s
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))

/**
 * Adds an invisible signature field to the PDF and signs the whole file with
 * a detached CMS signature (adbe.pkcs7.detached): everything except the
 * signature's own bytes, as /ByteRange says.
 */
export async function signPdf(
  bytes: Uint8Array,
  key: { privateKey: string; certificate: string },
  meta: { name: string; reason: string; at: Date },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  const context = pdf.context
  const byteRange = PDFArray.withContext(context)
  byteRange.push(PDFNumber.of(0))
  for (let i = 0; i < 3; i++) byteRange.push(PDFName.of(MARK))
  const signature = context.register(
    context.obj({
      Type: 'Sig',
      Filter: 'Adobe.PPKLite',
      SubFilter: 'adbe.pkcs7.detached',
      ByteRange: byteRange,
      Contents: PDFHexString.of('0'.repeat(SIGNATURE_BYTES * 2)),
      Reason: PDFHexString.fromText(meta.reason),
      Name: PDFHexString.fromText(meta.name),
      M: PDFString.fromDate(meta.at),
    }),
  )
  const page = pdf.getPage(0)
  const widget = context.register(
    context.obj({
      Type: 'Annot',
      Subtype: 'Widget',
      FT: 'Sig',
      Rect: [0, 0, 0, 0],
      V: signature,
      T: PDFHexString.fromText(`OpenSignature ${meta.at.toISOString()}`),
      F: 132,
      P: page.ref,
    }),
  )
  page.node.addAnnot(widget)
  const form = pdf.catalog.getOrCreateAcroForm()
  form.addField(widget)
  form.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3))
  const out = await pdf.save({ useObjectStreams: false, updateFieldAppearances: false })

  const text = latin1(out)
  const placeholder = `<${'0'.repeat(SIGNATURE_BYTES * 2)}>`
  const contentsAt = text.lastIndexOf(placeholder)
  const range = /\/ByteRange\s*\[\s*0\s+\/\*{10}\s+\/\*{10}\s+\/\*{10}\s*\]/g
  let found: RegExpExecArray | null = null
  for (let m = range.exec(text); m; m = range.exec(text)) found = m
  if (contentsAt < 0 || !found) throw new SignPdfError('The signature placeholder was not written')
  const end = contentsAt + placeholder.length
  const ranges = [0, contentsAt, end, out.length - end]
  const written = `/ByteRange [${ranges.join(' ')}]`
  if (written.length > found[0].length) throw new SignPdfError('The byte range does not fit')
  out.set(ascii(written.padEnd(found[0].length, ' ')), found.index)

  const cms = await signDetached(concat([out.subarray(0, contentsAt), out.subarray(end)]), key, meta.at)
  if (cms.length > SIGNATURE_BYTES) throw new SignPdfError('The signature does not fit')
  const hexed = [...cms].map((b) => b.toString(16).padStart(2, '0')).join('').padEnd(SIGNATURE_BYTES * 2, '0')
  out.set(ascii(`<${hexed}>`), contentsAt)
  return out
}

export type PdfSignature = Verified & { coversWholeFile: boolean }

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/**
 * Every signature of a PDF with its check: the signed byte ranges unchanged,
 * the CMS signature valid, and whether it covers the file up to its end.
 */
export async function verifyPdf(bytes: Uint8Array): Promise<PdfSignature[]> {
  const text = latin1(bytes)
  const out: PdfSignature[] = []
  const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g
  for (let m = range.exec(text); m; m = range.exec(text)) {
    const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
    if (a !== 0 || b <= 0 || c <= b || c + d > bytes.length) continue
    const hm = /^<([0-9a-fA-F\s]*)>$/.exec(text.slice(b, c))
    if (!hm) continue
    const digits = hm[1]!.replace(/\s/g, '')
    const raw = new Uint8Array(Math.floor(digits.length / 2))
    for (let i = 0; i < raw.length; i++) raw[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16)
    // The placeholder is padded with zeros after the DER.
    const end = asn1js.fromBER(raw.slice().buffer).offset
    const checked =
      end > 0
        ? await verifyDetached(raw.subarray(0, end), concat([bytes.subarray(0, b), bytes.subarray(c, c + d)]))
        : { valid: false, digestMatches: false, signatureMatches: false, signedAt: null, signer: null, fingerprint: null, validUntil: null }
    out.push({ ...checked, coversWholeFile: c + d === bytes.length })
  }
  return out
}
