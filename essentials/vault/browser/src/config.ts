export const PRODUCTION_URL = 'https://app.openbase.one'

export const OPENBASE_URL: string = import.meta.env?.VITE_OPENBASE_URL || PRODUCTION_URL

export const RUNTIME_HOSTS = ['https://*.apps.openbase.one/*']

export const CLIENT_ID = 'app_vault_chrome'

export const MANIFEST_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEApWE6FalyDvPmiPpAbJ2BYiBH7ytRyelja+lfTunThQuNyY9mX9qz+LwCYs70eTD94/CvqKuDtxeamD3qJIYZ4mNkxEUzH2ESlM4mtSl8WfjFHhtuHZ9p3q0NJYgt9e+gHliNcK69YqFG2Kxn/i3f5rEiRf+mEmX6+4aPPzlO/15xinOvJyCRPfOR5n8P5seXgFvgL+RGRSM3QzMuqjmKt9awypqobdLU29aNPSqk/uzAIiYmB+X/ql1Dc/pkMzh61JyBUYP8ts5TeUaGXoFceaYdvkLA7f56vtHeSgGHy9TGGP8A4flYYr7eY0emD6IB5P0zVtumRXlRCOrCS6meswIDAQAB'

export const IDLE_CHOICES = [1, 5, 10, 30, 60, 240] as const
export const CLIPBOARD_CHOICES = [30, 90, 180, 0] as const
export type Settings = { idleMinutes: (typeof IDLE_CHOICES)[number]; clipboardSeconds: (typeof CLIPBOARD_CHOICES)[number] }
export const DEFAULT_SETTINGS: Settings = { idleMinutes: 5, clipboardSeconds: 90 }

export const MAX_SEARCH_QUERY = 1024
