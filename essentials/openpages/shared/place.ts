export type Place = { address: string; lat: number | null; lng: number | null }

const ADDRESS_MAX = 500
const AT = /^(.*?)\s*\(\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*\)$/s

const inRange = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180

export function readPlace(text: string): Place | null {
  const v = text.trim()
  if (!v) return null
  const at = AT.exec(v)
  if (!at) return v.length <= ADDRESS_MAX ? { address: v, lat: null, lng: null } : null
  const lat = Number(at[2])
  const lng = Number(at[3])
  if (!inRange(lat, lng)) return null
  const address = at[1]!.trim()
  return address.length <= ADDRESS_MAX ? { address, lat, lng } : null
}

export function placeText(value: unknown): string | null {
  if (typeof value === 'string') {
    const place = readPlace(value)
    return place ? writePlace(place) : null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const address = typeof raw.address === 'string' ? raw.address.trim() : ''
  const hasAt = raw.lat !== undefined && raw.lat !== null && raw.lng !== undefined && raw.lng !== null
  if ((raw.lat === undefined || raw.lat === null) !== (raw.lng === undefined || raw.lng === null)) return null
  if (hasAt && (typeof raw.lat !== 'number' || typeof raw.lng !== 'number' || !inRange(raw.lat, raw.lng))) return null
  if (address.length > ADDRESS_MAX || (!address && !hasAt)) return null
  return writePlace({ address, lat: hasAt ? (raw.lat as number) : null, lng: hasAt ? (raw.lng as number) : null })
}

export function writePlace(place: Place): string {
  if (place.lat === null || place.lng === null) return place.address
  const at = `(${place.lat.toFixed(5)}, ${place.lng.toFixed(5)})`
  return place.address ? `${place.address} ${at}` : at
}
