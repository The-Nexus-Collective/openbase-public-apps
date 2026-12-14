/** ISO 3166-1 alpha-2: the countries a nationality, a country of birth or an address names. */
export const COUNTRY_CODES = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ',
  'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ',
  'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR',
  'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY',
  'HK', 'HM', 'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP',
  'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY',
  'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ',
  'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY',
  'QA', 'RE', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ',
  'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ',
  'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'XK', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
] as const

/** A country as the reader's language names it, e.g. Indien or Indie for IN; the code itself only when the browser knows no name. */
export function countryName(code: string | null | undefined, locale: string): string {
  if (!code) return ''
  // Text kept before countries were picked (e.g. "indisch") stays as it was written.
  if (!/^[A-Za-z]{2}$/.test(code)) return code
  const upper = code.toUpperCase()
  try {
    return new Intl.DisplayNames([locale], { type: 'region', fallback: 'code' }).of(upper) ?? upper
  } catch {
    return upper
  }
}

/** Every country to pick, named and sorted in the reader's language; a code kept that is not in the list stays offered. */
export function countryOptions(locale: string, kept?: string | null): { value: string; label: string }[] {
  const codes: string[] = [...COUNTRY_CODES]
  if (kept && !codes.includes(kept)) codes.push(kept)
  const sorter = new Intl.Collator(locale)
  return codes.map((value) => ({ value, label: countryName(value, locale) })).sort((a, b) => sorter.compare(a.label, b.label))
}

let byName: Map<string, string> | null = null

/**
 * The ISO code a cell names a country by: the code itself, or the country's name in one of the platform's languages
 * (`Deutschland`, `Polen`, `Germany`, `Polska`), as another tool's export writes it. Null when it names none.
 */
export function countryCodeOf(cell: string): string | null {
  const text = cell.trim()
  if (/^[A-Za-z]{2}$/.test(text)) return text.toUpperCase()
  const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '')
  if (!byName) {
    byName = new Map()
    for (const locale of ['en', 'de', 'pl', 'nb']) {
      try {
        const names = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' })
        for (const code of COUNTRY_CODES) {
          const name = names.of(code)
          if (name && !byName.has(fold(name))) byName.set(fold(name), code)
        }
      } catch {
        // Without region names only codes are read.
      }
    }
  }
  return byName.get(fold(text)) ?? null
}
