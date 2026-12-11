export type SignalsLocale = 'en' | 'de' | 'pl' | 'nb'

export type LocalizedHint = Record<SignalsLocale, string>

export const PIPELINE_CRM_REQUIRED_HINT: LocalizedHint = {
  en: 'Pipeline and OpenCRM are needed in this workspace. Install them from the OpenGTM bundle in the App Store.',
  de: 'Pipeline und OpenCRM werden in diesem Workspace benötigt. Installiere sie über das OpenGTM-Paket im App Store.',
  pl: 'Pipeline i OpenCRM są wymagane w tej przestrzeni roboczej. Zainstaluj je z pakietu OpenGTM w App Store.',
  nb: 'Pipeline og OpenCRM trengs i dette arbeidsområdet. Installer dem fra OpenGTM-pakken i App Store.',
}

export const DOMAIN_CHECK_UNAVAILABLE_HINT: LocalizedHint = {
  en: 'Pipeline and OpenCRM are needed to check domain eligibility. Discovered candidates are held until Pipeline and OpenCRM are installed and answer.',
  de: 'Pipeline und OpenCRM werden für die Domain-Prüfung benötigt. Gefundene Kandidaten werden zurückgehalten, bis Pipeline und OpenCRM installiert sind und antworten.',
  pl: 'Pipeline i OpenCRM są wymagane do sprawdzenia domen. Znalezieni kandydaci są wstrzymani, dopóki Pipeline i OpenCRM nie zostaną zainstalowane i nie odpowiedzą.',
  nb: 'Pipeline og OpenCRM trengs for å sjekke domener. Funne kandidater holdes tilbake til Pipeline og OpenCRM er installert og svarer.',
}

export function localizedHint(hint: LocalizedHint, locale?: string | null): string {
  const key = (locale?.slice(0, 2).toLowerCase() ?? 'en') as SignalsLocale
  return hint[key] ?? hint.en
}
