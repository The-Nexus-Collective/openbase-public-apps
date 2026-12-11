/**
 * The method of a gender pay gap report as a document for the workers' representatives (Art. 9(6) Directive
 * 2023/970): who was counted, what counts as pay, how a gap and the groups are formed. Only the report's own numbers,
 * nothing about a person. Not legal advice.
 */
import { strings } from './strings'

export type MethodReport = { legalEntityName: string | null; year: number; day: string; people: number; left: number; min: number; threshold: number; consultedWith: string | null }

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The method as a whole HTML document in `language`, with headings and paragraphs only, so the PDF reads in order. */
export function methodHtml(r: MethodReport, language: string, made: string): string {
  const t = strings.for(language)
  const day = (d: string) => new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(r.threshold / 100)
  const entity = r.legalEntityName ?? ''
  const part = (heading: string, ...paras: string[]) => `<h2>${escape(heading)}</h2>${paras.map((p) => `<p>${escape(p)}</p>`).join('')}`
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><title>${escape(t('methodTitle', { entity, year: r.year }))}</title><style>
body{font-family:Helvetica,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111}h1{font-size:15pt;margin:0 0 14pt}h2{font-size:12pt;margin:16pt 0 6pt}p{margin:0 0 8pt}.made{color:#555}
</style></head><body>
<h1>${escape(t('methodTitle', { entity, year: r.year }))}</h1>
<p class="made">${escape(t('methodMade', { date: day(made) }))}</p>
${part(t('methodCountedTitle'), t('methodCounted', { day: day(r.day), entity, people: r.people, left: r.left }))}
${part(t('methodPayTitle'), t('methodPay'), t('methodHourly'))}
${part(t('methodGapTitle'), t('methodGap'))}
${part(t('methodGroupsTitle'), t('methodGroups', { min: r.min }), t('methodThreshold', { threshold: percent }))}
${part(t('methodConsultedTitle'), r.consultedWith ? t('methodConsulted', { with: r.consultedWith }) : t('methodNotConsulted'), t('methodSource'))}
</body></html>`
}

export type ReportPdf = MethodReport & { indicators: Record<string, unknown>; categories: { category: string; women: number; men: number; gapBase: number | null; gapExtra: number | null; hidden: boolean }[] }

/**
 * The gender pay gap report as a whole HTML document in `language`, to hand over or send: indicators (a)–(f) and (g)
 * per category, as the report keeps them, with row headers so the tagged PDF reads each figure with its name.
 */
export function reportHtml(r: ReportPdf, language: string, made: string): string {
  const t = strings.for(language)
  const day = (d: string) => new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
  const pct = (x: unknown) => (typeof x === 'number' ? new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(x / 100) : t('tooFewToShow'))
  const i = r.indicators as { meanGap?: number | null; meanGapHourly?: number | null; meanGapExtra?: number | null; medianGap?: number | null; medianGapHourly?: number | null; medianGapExtra?: number | null; extraShareWomen?: number | null; extraShareMen?: number | null; quartiles?: { women: number; men: number }[] | null }
  const shares = (w: unknown, m: unknown) => (typeof w === 'number' && typeof m === 'number' ? t('sharesWomenMen', { women: pct(w), men: pct(m) }) : t('tooFewToShow'))
  const lines: [string, string][] = [
    [t('indicatorA'), pct(i.meanGap)],
    ...(i.meanGapHourly !== undefined ? [[t('indicatorAHourly'), pct(i.meanGapHourly)] as [string, string]] : []),
    [t('indicatorB'), pct(i.meanGapExtra)],
    [t('indicatorC'), pct(i.medianGap)],
    ...(i.medianGapHourly !== undefined ? [[t('indicatorCHourly'), pct(i.medianGapHourly)] as [string, string]] : []),
    [t('indicatorD'), pct(i.medianGapExtra)],
    [t('indicatorE'), shares(i.extraShareWomen, i.extraShareMen)],
    ...((i.quartiles ?? []).map((q, n) => [t(`quartile${n + 1}` as 'quartile1'), shares(q.women, q.men)]) as [string, string][]),
  ]
  const category = (key: string) => {
    const [kind, ...rest] = key.split(':')
    return kind === 'grade' ? t('gradeLabel', { grade: rest.join(':') }) : rest.join(':')
  }
  const entity = r.legalEntityName ?? ''
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><title>${escape(t('reportOf', { entity, year: r.year }))}</title><style>
body{font-family:Helvetica,Arial,sans-serif;font-size:10.5pt;line-height:1.45;color:#111}h1{font-size:15pt;margin:0 0 6pt}h2{font-size:12pt;margin:16pt 0 6pt}p{margin:0 0 8pt}.made{color:#555}table{width:100%;border-collapse:collapse}th,td{padding:3pt 4pt;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right;white-space:nowrap}thead th{font-weight:bold}
</style></head><body>
<h1>${escape(t('reportOf', { entity, year: r.year }))}</h1>
<p class="made">${escape(t('methodMade', { date: day(made) }))}</p>
<p>${escape(t('reportCounted', { day: day(r.day), people: r.people, left: r.left, min: r.min }))}</p>
<table>${lines.map(([k, v]) => `<tr><th scope="row">${escape(k)}</th><td class="n">${escape(v)}</td></tr>`).join('')}</table>
<h2>${escape(t('categoriesG'))}</h2>
<table><thead><tr><th scope="col">${escape(t('category'))}</th><th scope="col" class="n">${escape(t('womenMen'))}</th><th scope="col" class="n">${escape(t('gapBase'))}</th><th scope="col" class="n">${escape(t('gapExtra'))}</th></tr></thead><tbody>
${r.categories.map((c) => `<tr><th scope="row">${escape(category(c.category))}</th><td class="n">${c.hidden ? '–' : `${c.women} / ${c.men}`}</td><td class="n">${escape(c.hidden ? t('tooFewToShow') : pct(c.gapBase))}</td><td class="n">${escape(c.hidden ? '' : pct(c.gapExtra))}</td></tr>`).join('')}
</tbody></table>
<p class="made">${escape(t('methodSource'))}</p>
</body></html>`
}
