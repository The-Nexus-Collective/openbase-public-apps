import type { Locale } from './types'
import { safeZone } from './tz'

export type MailStrings = {
  hello: string
  confirmedSubject: string
  confirmedBody: string
  rescheduledSubject: string
  rescheduledBody: string
  cancelledByGuestSubject: string
  cancelledByGuestBody: string
  cancelledByHostSubject: string
  cancelledByHostBody: string
  reminderSubject: string
  reminderBody: string
  when: string
  hostTime: string
  with: string
  where: string
  videoCall: string
  phoneCall: string
  joinVideo: string
  guestHint: string
  hostHint: string
  hostDetails: string
  reason: string
  manage: string
  footer: string
  notifyBookedTitle: string
  notifyBookedBody: string
  notifyRescheduledTitle: string
  notifyRescheduledBody: string
  notifyCancelledTitle: string
  notifyCancelledBody: string
  calMessage: string
  calPhone: string
  calManage: string
  calVideoLabel: string
}

const en: MailStrings = {
  hello: 'Hello {name},',
  confirmedSubject: 'Confirmed: {title} with {host}',
  confirmedBody: 'Your booking for {title} with {host} is confirmed.',
  rescheduledSubject: 'Rescheduled: {title} with {host}',
  rescheduledBody: 'Your booking for {title} with {host} has been moved to a new time.',
  cancelledByGuestSubject: 'Cancelled: {title} with {host}',
  cancelledByGuestBody: 'Your booking for {title} with {host} has been cancelled.',
  cancelledByHostSubject: 'Cancelled: {title} with {host}',
  cancelledByHostBody: '{host} cancelled your booking for {title}.',
  reminderSubject: 'Reminder: {title} with {host}',
  reminderBody: 'A short reminder: your booking for {title} with {host} starts soon.',
  when: 'When',
  hostTime: 'Host time zone',
  with: 'With',
  where: 'Where',
  videoCall: 'Video call',
  phoneCall: 'Phone',
  joinVideo: 'Join video call',
  guestHint: 'Open the link in your browser and enter your name. The host will let you in. No account or download needed.',
  hostHint: 'Open the link while signed in to your workspace to let your guest in.',
  hostDetails: 'Guest details',
  reason: 'Reason',
  manage: 'Reschedule or cancel',
  footer: 'You received this mail because this address was used to book {title} with {host}.',
  notifyBookedTitle: 'New booking: {title}',
  notifyBookedBody: '{guest} booked {when}',
  notifyRescheduledTitle: 'Booking rescheduled: {title}',
  notifyRescheduledBody: '{guest} moved the booking to {when}',
  notifyCancelledTitle: 'Booking cancelled: {title}',
  notifyCancelledBody: '{guest} cancelled {when}',
  calMessage: 'Message',
  calPhone: 'Phone',
  calManage: 'Reschedule or cancel',
  calVideoLabel: 'Video call',
}

const de: MailStrings = {
  hello: 'Hallo {name},',
  confirmedSubject: 'Bestätigt: {title} mit {host}',
  confirmedBody: 'Deine Buchung für {title} mit {host} ist bestätigt.',
  rescheduledSubject: 'Verschoben: {title} mit {host}',
  rescheduledBody: 'Deine Buchung für {title} mit {host} wurde auf einen neuen Termin verschoben.',
  cancelledByGuestSubject: 'Storniert: {title} mit {host}',
  cancelledByGuestBody: 'Deine Buchung für {title} mit {host} wurde storniert.',
  cancelledByHostSubject: 'Storniert: {title} mit {host}',
  cancelledByHostBody: '{host} hat deine Buchung für {title} storniert.',
  reminderSubject: 'Erinnerung: {title} mit {host}',
  reminderBody: 'Eine kurze Erinnerung: Dein Termin {title} mit {host} beginnt bald.',
  when: 'Wann',
  hostTime: 'Zeitzone des Gastgebers',
  with: 'Mit',
  where: 'Wo',
  videoCall: 'Videoanruf',
  phoneCall: 'Telefon',
  joinVideo: 'Am Videogespräch teilnehmen',
  guestHint: 'Öffne den Link im Browser und gib deinen Namen ein. Der Gastgeber lässt dich herein. Keine Anmeldung oder Installation erforderlich.',
  hostHint: 'Melde dich bei OpenBase an und öffne den Link, um deinen Gast hereinzulassen.',
  hostDetails: 'Angaben des Gastes',
  reason: 'Grund',
  manage: 'Verschieben oder stornieren',
  footer: 'Du bekommst diese Mail, weil mit dieser Adresse {title} bei {host} gebucht wurde.',
  notifyBookedTitle: 'Neue Buchung: {title}',
  notifyBookedBody: '{guest} hat {when} gebucht',
  notifyRescheduledTitle: 'Buchung verschoben: {title}',
  notifyRescheduledBody: '{guest} hat den Termin auf {when} verschoben',
  notifyCancelledTitle: 'Buchung storniert: {title}',
  notifyCancelledBody: '{guest} hat {when} storniert',
  calMessage: 'Nachricht',
  calPhone: 'Telefon',
  calManage: 'Verschieben oder stornieren',
  calVideoLabel: 'Videoanruf',
}

const pl: MailStrings = {
  hello: 'Cześć {name},',
  confirmedSubject: 'Potwierdzono: {title} z {host}',
  confirmedBody: 'Twoja rezerwacja {title} z {host} została potwierdzona.',
  rescheduledSubject: 'Zmieniono termin: {title} z {host}',
  rescheduledBody: 'Twoja rezerwacja {title} z {host} została przeniesiona na nowy termin.',
  cancelledByGuestSubject: 'Anulowano: {title} z {host}',
  cancelledByGuestBody: 'Twoja rezerwacja {title} z {host} została anulowana.',
  cancelledByHostSubject: 'Anulowano: {title} z {host}',
  cancelledByHostBody: '{host} anulował(a) Twoją rezerwację {title}.',
  reminderSubject: 'Przypomnienie: {title} z {host}',
  reminderBody: 'Krótkie przypomnienie: spotkanie {title} z {host} zaczyna się wkrótce.',
  when: 'Kiedy',
  hostTime: 'Strefa czasowa gospodarza',
  with: 'Z kim',
  where: 'Gdzie',
  videoCall: 'Rozmowa wideo',
  phoneCall: 'Telefon',
  joinVideo: 'Dołącz do rozmowy wideo',
  guestHint: 'Otwórz link w przeglądarce i wpisz swoje imię. Gospodarz wpuści Cię na spotkanie. Nie potrzebujesz konta ani aplikacji.',
  hostHint: 'Zaloguj się do swojego obszaru roboczego i otwórz link, aby wpuścić gościa.',
  hostDetails: 'Dane gościa',
  reason: 'Powód',
  manage: 'Zmień termin lub anuluj',
  footer: 'Otrzymujesz tę wiadomość, ponieważ ten adres został użyty do rezerwacji {title} u {host}.',
  notifyBookedTitle: 'Nowa rezerwacja: {title}',
  notifyBookedBody: '{guest} zarezerwował(a) {when}',
  notifyRescheduledTitle: 'Zmieniono termin: {title}',
  notifyRescheduledBody: '{guest} przeniósł/przeniosła spotkanie na {when}',
  notifyCancelledTitle: 'Anulowano rezerwację: {title}',
  notifyCancelledBody: '{guest} anulował(a) {when}',
  calMessage: 'Wiadomość',
  calPhone: 'Telefon',
  calManage: 'Zmień termin lub anuluj',
  calVideoLabel: 'Rozmowa wideo',
}

const nb: MailStrings = {
  hello: 'Hei {name},',
  confirmedSubject: 'Bekreftet: {title} med {host}',
  confirmedBody: 'Bestillingen din for {title} med {host} er bekreftet.',
  rescheduledSubject: 'Flyttet: {title} med {host}',
  rescheduledBody: 'Bestillingen din for {title} med {host} er flyttet til et nytt tidspunkt.',
  cancelledByGuestSubject: 'Avbestilt: {title} med {host}',
  cancelledByGuestBody: 'Bestillingen din for {title} med {host} er avbestilt.',
  cancelledByHostSubject: 'Avbestilt: {title} med {host}',
  cancelledByHostBody: '{host} har avbestilt {title}.',
  reminderSubject: 'Påminnelse: {title} med {host}',
  reminderBody: 'En kort påminnelse: møtet {title} med {host} starter snart.',
  when: 'Når',
  hostTime: 'Vertens tidssone',
  with: 'Med',
  where: 'Hvor',
  videoCall: 'Videosamtale',
  phoneCall: 'Telefon',
  joinVideo: 'Bli med i videosamtalen',
  guestHint: 'Åpne lenken i nettleseren og skriv inn navnet ditt. Verten slipper deg inn. Du trenger ingen konto eller app.',
  hostHint: 'Åpne lenken mens du er logget inn i arbeidsområdet for å slippe inn gjesten.',
  hostDetails: 'Opplysninger fra gjesten',
  reason: 'Begrunnelse',
  manage: 'Flytt eller avbestill',
  footer: 'Du får denne e-posten fordi denne adressen ble brukt til å bestille {title} hos {host}.',
  notifyBookedTitle: 'Ny bestilling: {title}',
  notifyBookedBody: '{guest} bestilte {when}',
  notifyRescheduledTitle: 'Bestilling flyttet: {title}',
  notifyRescheduledBody: '{guest} flyttet møtet til {when}',
  notifyCancelledTitle: 'Bestilling avbestilt: {title}',
  notifyCancelledBody: '{guest} avbestilte {when}',
  calMessage: 'Melding',
  calPhone: 'Telefon',
  calManage: 'Flytt eller avbestill',
  calVideoLabel: 'Videosamtale',
}

const ALL: Record<Locale, MailStrings> = { en, de, pl, nb }

export function mailStrings(locale: string | null | undefined): MailStrings {
  const lang = (locale ?? 'en').split('-')[0] as Locale
  return ALL[lang] ?? en
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m))
}

export function formatSlotRange(startIso: string, endIso: string, locale: Locale, timeZone: string): string {
  const tz = safeZone(timeZone)
  const s = new Date(startIso)
  const e = new Date(endIso)
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return ''
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: tz })
  const timeFmt = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: tz })
  const startDate = dateFmt.format(s)
  const endDate = dateFmt.format(e)
  const startTime = timeFmt.format(s)
  const endTime = timeFmt.format(e)
  return startDate === endDate ? `${startDate}, ${startTime}–${endTime} (${tz})` : `${startDate}, ${startTime} – ${endDate}, ${endTime} (${tz})`
}
