export type CountryLocaleDefault =
  | { label: string; currency: string; timeZone: string; multiTimeZone?: false }
  | { label: string; currency: string; timeZone: null; multiTimeZone: true; exampleTimeZones: string }

export const COUNTRY_LOCALE_DEFAULTS: Record<string, CountryLocaleDefault> = {
  DE: { label: 'Germany', timeZone: 'Europe/Berlin', currency: 'EUR' },
  AT: { label: 'Austria', timeZone: 'Europe/Vienna', currency: 'EUR' },
  CH: { label: 'Switzerland', timeZone: 'Europe/Zurich', currency: 'CHF' },
  DACH: { label: 'DACH', timeZone: 'Europe/Berlin', currency: 'EUR' },
  ES: { label: 'Spain', timeZone: 'Europe/Madrid', currency: 'EUR' },
  FR: { label: 'France', timeZone: 'Europe/Paris', currency: 'EUR' },
  IT: { label: 'Italy', timeZone: 'Europe/Rome', currency: 'EUR' },
  NL: { label: 'Netherlands', timeZone: 'Europe/Amsterdam', currency: 'EUR' },
  BE: { label: 'Belgium', timeZone: 'Europe/Brussels', currency: 'EUR' },
  LU: { label: 'Luxembourg', timeZone: 'Europe/Luxembourg', currency: 'EUR' },
  IE: { label: 'Ireland', timeZone: 'Europe/Dublin', currency: 'EUR' },
  PT: { label: 'Portugal', timeZone: 'Europe/Lisbon', currency: 'EUR' },
  FI: { label: 'Finland', timeZone: 'Europe/Helsinki', currency: 'EUR' },
  GR: { label: 'Greece', timeZone: 'Europe/Athens', currency: 'EUR' },
  SK: { label: 'Slovakia', timeZone: 'Europe/Bratislava', currency: 'EUR' },
  SI: { label: 'Slovenia', timeZone: 'Europe/Ljubljana', currency: 'EUR' },
  EE: { label: 'Estonia', timeZone: 'Europe/Tallinn', currency: 'EUR' },
  LV: { label: 'Latvia', timeZone: 'Europe/Riga', currency: 'EUR' },
  LT: { label: 'Lithuania', timeZone: 'Europe/Vilnius', currency: 'EUR' },
  HR: { label: 'Croatia', timeZone: 'Europe/Zagreb', currency: 'EUR' },
  CY: { label: 'Cyprus', timeZone: 'Asia/Nicosia', currency: 'EUR' },
  MT: { label: 'Malta', timeZone: 'Europe/Malta', currency: 'EUR' },
  GB: { label: 'United Kingdom', timeZone: 'Europe/London', currency: 'GBP' },
  UK: { label: 'United Kingdom', timeZone: 'Europe/London', currency: 'GBP' },
  PL: { label: 'Poland', timeZone: 'Europe/Warsaw', currency: 'PLN' },
  NO: { label: 'Norway', timeZone: 'Europe/Oslo', currency: 'NOK' },
  SE: { label: 'Sweden', timeZone: 'Europe/Stockholm', currency: 'SEK' },
  DK: { label: 'Denmark', timeZone: 'Europe/Copenhagen', currency: 'DKK' },
  CZ: { label: 'Czechia', timeZone: 'Europe/Prague', currency: 'CZK' },
  HU: { label: 'Hungary', timeZone: 'Europe/Budapest', currency: 'HUF' },
  RO: { label: 'Romania', timeZone: 'Europe/Bucharest', currency: 'RON' },
  BG: { label: 'Bulgaria', timeZone: 'Europe/Sofia', currency: 'BGN' },
  JP: { label: 'Japan', timeZone: 'Asia/Tokyo', currency: 'JPY' },
  SG: { label: 'Singapore', timeZone: 'Asia/Singapore', currency: 'SGD' },
  KR: { label: 'South Korea', timeZone: 'Asia/Seoul', currency: 'KRW' },
  IN: { label: 'India', timeZone: 'Asia/Kolkata', currency: 'INR' },
  AE: { label: 'United Arab Emirates', timeZone: 'Asia/Dubai', currency: 'AED' },
  IL: { label: 'Israel', timeZone: 'Asia/Jerusalem', currency: 'ILS' },
  ZA: { label: 'South Africa', timeZone: 'Africa/Johannesburg', currency: 'ZAR' },
  NZ: { label: 'New Zealand', timeZone: 'Pacific/Auckland', currency: 'NZD' },
  US: {
    label: 'United States',
    timeZone: null,
    currency: 'USD',
    multiTimeZone: true,
    exampleTimeZones: 'America/New_York, America/Chicago, America/Denver, or America/Los_Angeles',
  },
  USA: {
    label: 'United States',
    timeZone: null,
    currency: 'USD',
    multiTimeZone: true,
    exampleTimeZones: 'America/New_York, America/Chicago, America/Denver, or America/Los_Angeles',
  },
  CA: {
    label: 'Canada',
    timeZone: null,
    currency: 'CAD',
    multiTimeZone: true,
    exampleTimeZones: 'America/Toronto or America/Vancouver',
  },
  AU: {
    label: 'Australia',
    timeZone: null,
    currency: 'AUD',
    multiTimeZone: true,
    exampleTimeZones: 'Australia/Sydney, Australia/Melbourne, or Australia/Perth',
  },
  BR: {
    label: 'Brazil',
    timeZone: null,
    currency: 'BRL',
    multiTimeZone: true,
    exampleTimeZones: 'America/Sao_Paulo',
  },
  MX: {
    label: 'Mexico',
    timeZone: null,
    currency: 'MXN',
    multiTimeZone: true,
    exampleTimeZones: 'America/Mexico_City',
  },
}

const LANGUAGE_COUNTRY_FALLBACK: Record<string, string> = {
  de: 'DE',
  pl: 'PL',
  nb: 'NO',
  nn: 'NO',
  no: 'NO',
  sv: 'SE',
  da: 'DK',
  fi: 'FI',
  nl: 'NL',
  it: 'IT',
  cs: 'CZ',
  hu: 'HU',
  ro: 'RO',
  bg: 'BG',
  el: 'GR',
  ja: 'JP',
  ko: 'KR',
}

export function inferCountryLocaleDefaults(code: string, language: string, domain?: string | null): CountryLocaleDefault | null {
  const codePrefix = code.trim().toUpperCase().split(/[-_]/)[0] ?? ''
  if (codePrefix && COUNTRY_LOCALE_DEFAULTS[codePrefix]) {
    return COUNTRY_LOCALE_DEFAULTS[codePrefix]!
  }
  const cleanDomain = domain?.trim().toLowerCase() ?? ''
  if (cleanDomain.includes('.')) {
    const tld = cleanDomain.split('.').pop()?.toUpperCase() ?? ''
    if (tld && COUNTRY_LOCALE_DEFAULTS[tld]) return COUNTRY_LOCALE_DEFAULTS[tld]!
  }
  const langPrefix = language.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  const fallbackKey = LANGUAGE_COUNTRY_FALLBACK[langPrefix]
  if (fallbackKey && COUNTRY_LOCALE_DEFAULTS[fallbackKey]) {
    return COUNTRY_LOCALE_DEFAULTS[fallbackKey]!
  }
  return null
}

/**
 * Derives a market's time zone and currency from explicit input, existing/parent market values,
 * or the market's country — never falling back silently to America/New_York or USD.
 * Multi-timezone countries (such as US) require an explicit or inherited IANA time zone.
 */
export function resolveMarketLocaleDefaults(opts: {
  code: string
  language: string
  domain?: string | null
  inputTimeZone?: string | null
  inputCurrency?: string | null
  existingTimeZone?: string | null
  existingCurrency?: string | null
  parentTimeZone?: string | null
  parentCurrency?: string | null
}): { timeZone: string | null; currency: string | null; notices: string[] } {
  const country = inferCountryLocaleDefaults(opts.code, opts.language, opts.domain)
  const timeZone =
    opts.inputTimeZone?.trim() ||
    opts.existingTimeZone?.trim() ||
    opts.parentTimeZone?.trim() ||
    country?.timeZone ||
    null

  if (!timeZone && country?.multiTimeZone) {
    throw new Error(
      `Market "${opts.code}" (${country.label}) spans multiple time zones. Provide an IANA timeZone (for example ${country.exampleTimeZones}).`,
    )
  }

  const rawCurrency =
    opts.inputCurrency?.trim() ||
    opts.existingCurrency?.trim() ||
    opts.parentCurrency?.trim() ||
    country?.currency ||
    null
  const currency = rawCurrency ? rawCurrency.toUpperCase() : null

  const notices: string[] = []
  if (!timeZone) {
    notices.push(
      `Time zone could not be derived for market "${opts.code}". Set an IANA timeZone (for example Europe/Berlin or America/New_York) before running outbound sequences.`,
    )
  }
  if (!currency) {
    notices.push(`Currency could not be derived for market "${opts.code}". Set a 3-letter currency code (for example EUR or USD) when planning budgets.`)
  }
  return { timeZone, currency, notices }
}

export type MarketFormLocaleHints = {
  suggestedTimeZone: string | null
  timeZoneRequired: boolean
  exampleTimeZones: string | null
  suggestedCurrency: string | null
}

/**
 * Computes UI hints for the New Market form: prefills unambiguous country time zones,
 * marks timeZone required for multi-timezone countries unless inherited from a parent market,
 * and suggests the derived currency as a placeholder.
 */
export function getMarketFormLocaleHints(opts: {
  code: string
  language: string
  domain?: string | null
  parentTimeZone?: string | null
}): MarketFormLocaleHints {
  const country = inferCountryLocaleDefaults(opts.code, opts.language, opts.domain)
  const hasParentTimeZone = Boolean(opts.parentTimeZone?.trim())
  return {
    suggestedTimeZone: country?.timeZone ?? null,
    timeZoneRequired: Boolean(country?.multiTimeZone && !hasParentTimeZone),
    exampleTimeZones: country?.multiTimeZone ? country.exampleTimeZones : null,
    suggestedCurrency: country?.currency ?? null,
  }
}

/**
 * Resolves the effective timeZone and optional currency fields to submit from the New Market form.
 * Currency is submitted only when the person explicitly entered or changed it, so the server derives it from the country.
 */
export function buildMarketFormLocalePayload(opts: {
  code: string
  language: string
  domain?: string | null
  parentTimeZone?: string | null
  timeZone: string
  timeZoneTouched: boolean
  currency: string
  currencyTouched: boolean
}): { timeZone: string | undefined; currency: string | undefined; effectiveTimeZone: string; hints: MarketFormLocaleHints } {
  const hints = getMarketFormLocaleHints(opts)
  const effectiveTimeZone = opts.timeZoneTouched ? opts.timeZone : (hints.suggestedTimeZone ?? '')
  const trimmedTimeZone = effectiveTimeZone.trim()
  const trimmedCurrency = opts.currencyTouched ? opts.currency.trim() : ''
  return {
    timeZone: trimmedTimeZone || undefined,
    currency: trimmedCurrency || undefined,
    effectiveTimeZone,
    hints,
  }
}
