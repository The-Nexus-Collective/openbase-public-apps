import { FORM_ITEMS, type PlNotice, type StatementForm, type StatementItem } from '../shared/statement'
import type { Recurrence } from '../shared/pay'
import { formatDate, formatHours, formatMoney } from './hr'
import type { T } from './i18n'

type Money = { amount: string; currency: string }
type Address = { street: string | null; postalCode: string | null; city: string | null; country: string | null }

/** What `essentialTerms` answers. */
export type Statement = {
  on: string
  form: StatementForm
  employer: { name: string | null; legalForm: string | null; registerNumber: string | null; address: Address | null }
  employee: { name: string; address: Address | null; personnelNumber: string | null }
  startDate: string
  contractEndDate: string | null
  contractKind: 'indefinite' | 'fixed-term' | 'trial'
  place: { name: string; address: Address | null } | null
  workMode: 'office' | 'hybrid' | 'remote' | null
  jobTitle: string | null
  jobDescription: string | null
  probationEndDate: string | null
  pay: {
    base: { amount: Money; interval: 'month' | 'year' | 'hour'; paymentsPerYear: number | null; validFrom: string } | null
    components: { kind: string; name: string | null; amount: Money; recurrence: Recurrence; validFrom: string; validTo: string | null }[]
  } | null
  workingTime: { kind: 'fixed' | 'flexible' | 'trust-based' | 'shift'; weeklyHours: number | null; daysPerWeek: number | null; weeks: number; hours: number[] } | null
  leaveDays: number | null
  collectiveAgreement: string | null
  furtherTerms: string | null
  norm: { dailyHours: number; weeklyHours: number; share: number | null } | null
  notice: PlNotice | null
  missing: StatementItem[]
}

export type Section = { item: StatementItem; label: string; lines: string[] }

const address = (a: Address | null) => (a ? [a.street, [a.postalCode, a.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '')

/** Monday to Sunday in the viewer's language, from a known Monday. */
function weekdays(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))))
}

/** The document's title and the law it follows, by its form. */
export const statementTitle = (s: Pick<Statement, 'form'>, t: T) => (s.form === 'kp' ? t('st_title_kp') : t('st_title'))
const statementLaw = (s: Pick<Statement, 'form'>, t: T) => (s.form === 'kp' ? t('st_law_kp') : t('st_law'))

/** The statement item by item, in the order of its law (§ 2 (1) NachwG or art. 29 § 3 KP), in the viewer's language. */
export function statementSections(s: Statement, t: T, locale: string): Section[] {
  const date = (d: string) => formatDate(d, locale)
  const pay = s.pay?.base
  const time = s.workingTime
  const names = weekdays(locale)
  return [
    { item: 'employer', label: t('st_employer'), lines: [[s.employer.name, s.employer.legalForm].filter(Boolean).join(' '), address(s.employer.address), s.employer.registerNumber ?? ''] },
    { item: 'employee', label: t('st_employee'), lines: [s.employee.name, address(s.employee.address), s.employee.personnelNumber ? t('st_personnelNumber', { number: s.employee.personnelNumber }) : ''] },
    { item: 'start', label: t('st_start'), lines: [date(s.startDate)] },
    { item: 'fixedTerm', label: t('st_fixedTerm'), lines: [s.contractEndDate ? t('st_fixedUntil', { date: date(s.contractEndDate) }) : t('st_permanent')] },
    {
      item: 'place',
      label: t('st_place'),
      lines: [s.place ? [s.place.name, address(s.place.address)].filter(Boolean).join(', ') : '', s.workMode && s.workMode !== 'office' ? t('st_placeAlso', { mode: t(`workMode_${s.workMode}`) }) : ''],
    },
    { item: 'work', label: t('st_work'), lines: [s.jobTitle ?? '', s.jobDescription ?? ''] },
    { item: 'probation', label: t('st_probation'), lines: [s.probationEndDate ? t('st_probationUntil', { date: date(s.probationEndDate) }) : t('st_noProbation')] },
    {
      item: 'pay',
      label: t('st_pay'),
      lines: [
        pay ? `${t('st_basePay')}: ${t(`pay_per_${pay.interval}`, { amount: formatMoney(pay.amount, locale) })}${pay.interval === 'month' && pay.paymentsPerYear && pay.paymentsPerYear !== 12 ? `, ${t('st_salariesAYear', { n: pay.paymentsPerYear })}` : ''}` : '',
        ...(s.pay?.components ?? []).map((c) => {
          const what = c.name ? `${t(`pay_kind_${c.kind}` as never)} (${c.name})` : t(`pay_kind_${c.kind}` as never)
          const when = c.recurrence === 'once' ? date(c.validFrom) : [t(`pay_recurrence_${c.recurrence}`), c.validTo ? t('untilDate', { date: date(c.validTo) }) : null].filter(Boolean).join(' ')
          return `${what}: ${formatMoney(c.amount, locale)}, ${when}`
        }),
        s.form === 'kp' ? t('st_payMonthlyKp') : '',
      ],
    },
    {
      item: 'workingTime',
      label: t('st_workingTime'),
      lines: time
        ? [
            ...(s.norm ? [t('st_normKp', { daily: formatHours(s.norm.dailyHours, locale), weekly: formatHours(s.norm.weeklyHours, locale) }), s.norm.share ? t('st_shareKp', { share: formatHours(s.norm.share, locale) }) : ''] : []),
            t('st_hoursAWeek', { hours: formatHours(time.weeklyHours, locale), days: formatHours(time.daysPerWeek, locale) }),
            t(`kind_${time.kind}`),
            time.kind === 'fixed' && time.weeks === 1 ? time.hours.map((h, i) => (h ? `${names[i]} ${formatHours(h, locale)}` : null)).filter(Boolean).join(', ') : '',
          ]
        : [],
    },
    { item: 'leave', label: t('st_leave'), lines: s.leaveDays ? [t('st_leaveDays', { n: s.leaveDays })] : [] },
    {
      item: 'notice',
      label: t('st_notice'),
      lines: s.notice
        ? [
            t('st_noticeIs', { period: t(`st_period_${s.notice.period}`), basis: s.notice.basis }),
            s.notice.next ? t('st_noticeRises', { period: t(`st_period_${s.notice.next.period}`), date: date(s.notice.next.from) }) : '',
          ]
        : [],
    },
    { item: 'collectiveAgreement', label: t('st_collective'), lines: [s.collectiveAgreement ?? t('st_noCollective')] },
    { item: 'furtherTerms', label: t('st_further'), lines: s.furtherTerms ? s.furtherTerms.split(/\r?\n/) : [] },
  ]
    .map((x) => ({ ...x, item: x.item as StatementItem, lines: x.lines.filter((l) => l.trim()) }))
    .filter((x) => FORM_ITEMS[s.form].includes(x.item))
    .sort((a, b) => FORM_ITEMS[s.form].indexOf(a.item) - FORM_ITEMS[s.form].indexOf(b.item))
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The statement as a page of its own, to print, keep or file: HTML, so it opens in every browser and prints as it is. */
export function statementHtml(s: Statement, t: T, locale: string): string {
  const title = statementTitle(s, t)
  const rows = statementSections(s, t, locale)
    .map((x) => `<section><h2>${escape(x.label)}</h2>${x.lines.length ? x.lines.map((l) => `<p>${escape(l)}</p>`).join('') : '<p>—</p>'}</section>`)
    .join('\n')
  const lang = locale.split(/[-_]/)[0] ?? 'en'
  return `<!doctype html>
<html lang="${escape(lang)}">
<head>
<meta charset="utf-8">
<title>${escape(`${title} – ${s.employee.name}`)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;max-width:46rem;margin:2.5rem auto;padding:0 1.5rem;color:#1a1a1a;line-height:1.5}
h1{font-size:1.4rem;margin:0 0 .25rem}h2{font-size:1rem;margin:1.25rem 0 .25rem}p{margin:.15rem 0}.muted{color:#555}
.signatures{display:flex;gap:3rem;margin-top:3rem}.signatures div{flex:1;border-top:1px solid #1a1a1a;padding-top:.25rem;font-size:.9rem}
@media print{body{margin:0}}
</style>
</head>
<body>
<h1>${escape(title)}</h1>
<p class="muted">${escape(statementLaw(s, t))} · ${escape(t('st_asOf', { date: formatDate(s.on, locale) }))}</p>
${rows}
<div class="signatures"><div>${escape(t('st_signEmployer'))}</div><div>${escape(t('st_signReceived'))}</div></div>
</body>
</html>
`
}
