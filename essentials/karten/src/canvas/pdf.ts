/** A PDF with one JPEG per page, each page the card's size in millimetres; enough for a print shop. */
export async function jpegPdf(pages: { jpeg: Blob; width: number; height: number }[], widthMm: number, heightMm: number): Promise<Blob> {
  const pt = (mm: number) => ((mm / 25.4) * 72).toFixed(2)
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk
    parts.push(bytes)
    length += bytes.length
  }
  const object = (n: number, body: string | (() => void)) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    if (typeof body === 'string') push(body)
    else body()
    push('\nendobj\n')
  }
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  const w = pt(widthMm)
  const h = pt(heightMm)
  for (const [i, page] of pages.entries()) {
    const n = 3 + i * 3
    const bytes = new Uint8Array(await page.jpeg.arrayBuffer())
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`)
    object(n + 1, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`)
      push(bytes)
      push('\nendstream')
    })
    object(n + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
  }
  const count = 3 + pages.length * 3
  const xref = length
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n] ?? 0).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
