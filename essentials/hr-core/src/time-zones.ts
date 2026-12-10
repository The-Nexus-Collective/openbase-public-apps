/** A time zone as the reader's language names it, with its city, e.g. "Mitteleuropäische Zeit (Berlin)" for Europe/Berlin. */
export function zoneName(zone: string | null | undefined, locale: string): string {
  if (!zone) return ''
  const city = (zone.split('/').pop() ?? zone).replace(/_/g, ' ')
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value
    return name ? `${name} (${city})` : zone
  } catch {
    return zone
  }
}

/** Every time zone the browser knows, named in the reader's language; one kept that it does not know stays offered. */
export function zoneOptions(locale: string, kept?: string | null): { value: string; label: string }[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  const zones = supported ? supported('timeZone') : []
  const all = kept && !zones.includes(kept) ? [...zones, kept] : zones
  const sorter = new Intl.Collator(locale)
  return all.map((value) => ({ value, label: zoneName(value, locale) })).sort((a, b) => sorter.compare(a.label, b.label))
}
