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
