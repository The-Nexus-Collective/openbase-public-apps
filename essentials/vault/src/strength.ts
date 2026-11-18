export const MIN_MASTER_PASSWORD = 14
export type Strength = { score: 0 | 1 | 2 | 3; label: 'Too short' | 'Weak' | 'Fair' | 'Strong'; tone: 'danger' | 'warning' | 'success' }

const POOLS: Array<[RegExp, number]> = [[/[a-z]/, 26], [/[A-Z]/, 26], [/[0-9]/, 10], [/[^a-zA-Z0-9]/, 33]]

export function passwordStrength(password: string): Strength {
  const chars = [...password]
  if (chars.length < MIN_MASTER_PASSWORD) return { score: 0, label: 'Too short', tone: 'danger' }
  const pool = POOLS.reduce((sum, [pattern, size]) => sum + (pattern.test(password) ? size : 0), 0)
  const unit = [...(password.match(/^(.+?)\1+$/su)?.[1] ?? password)]
  const bits = Math.min(unit.length, new Set(unit).size * 2) * Math.log2(pool)
  if (bits < 70) return { score: 1, label: 'Weak', tone: 'danger' }
  if (bits < 100) return { score: 2, label: 'Fair', tone: 'warning' }
  return { score: 3, label: 'Strong', tone: 'success' }
}
