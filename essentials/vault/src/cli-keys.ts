export const MAX_CLI_KEY_VAULTS = 20
export const MAX_CLI_KEYS = 20
export const MAX_CLI_KEY_LABEL = 80
export const MAX_CLI_KEY_DAYS = 365
export const CLI_KEY_DAY_OPTIONS = [7, 30, 90, 365] as const

export function cliKeyExpiry(days: number, now = Date.now()): string {
  if (!Number.isInteger(days) || days < 1 || days > MAX_CLI_KEY_DAYS) throw new Error(`An access key is valid for 1 to ${MAX_CLI_KEY_DAYS} days`)
  return new Date(now + days * 86_400_000).toISOString()
}
