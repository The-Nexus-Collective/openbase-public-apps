import { addDays } from './dates'

/** How long before a Saturday holiday HR hears of it: time to fit the day off into the schedule of the settlement period. */
export const SATURDAY_NOTICE_DAYS = 60

/** The public holidays on a Saturday that HR should hear of on `today`: from SATURDAY_NOTICE_DAYS before to the day itself, so a run that missed days catches up. */
export function saturdayHolidaysDue<H extends { date: string }>(holidays: readonly H[], today: string): H[] {
  return holidays.filter((h) => new Date(`${h.date}T00:00:00Z`).getUTCDay() === 6 && today >= addDays(h.date, -SATURDAY_NOTICE_DAYS) && today <= h.date)
}

export type NoticeLang = 'en' | 'de' | 'pl' | 'nb'

/** The notice: which holiday, its date, and the duty (art. 130 § 2 KP). */
export const SATURDAY_TEXT: Record<NoticeLang, { title: (entity: string, holiday: string, date: string) => string; body: string }> = {
  en: {
    title: (e, h, d) => `${e}: ${h} falls on Saturday ${d}`,
    body: 'A public holiday on a Saturday reduces working time, so everyone is owed another day off in the same settlement period (art. 130 § 2 of the Polish Labour Code). Set that day as a company day closed for this legal entity’s locations.',
  },
  de: {
    title: (e, h, d) => `${e}: ${h} fällt auf Samstag, ${d}`,
    body: 'Ein Feiertag an einem Samstag verkürzt die Arbeitszeit; allen steht dafür ein anderer freier Tag im selben Abrechnungszeitraum zu (Art. 130 § 2 des polnischen Arbeitsgesetzbuchs). Legen Sie diesen Tag als geschlossenen Betriebstag für die Standorte dieser Gesellschaft an.',
  },
  pl: {
    title: (e, h, d) => `${e}: ${h} przypada w sobotę ${d}`,
    body: 'Święto przypadające w sobotę obniża wymiar czasu pracy, więc każdemu przysługuje inny dzień wolny w tym samym okresie rozliczeniowym (art. 130 § 2 Kodeksu pracy). Ustaw ten dzień jako dzień firmowy wolny od pracy dla lokalizacji tego podmiotu.',
  },
  nb: {
    title: (e, h, d) => `${e}: ${h} faller på lørdag ${d}`,
    body: 'En helligdag på en lørdag reduserer arbeidstiden, så alle har krav på en annen fridag i samme oppgjørsperiode (art. 130 § 2 i den polske arbeidsloven). Legg inn den dagen som en stengt firmadag for denne juridiske enhetens lokasjoner.',
  },
}
