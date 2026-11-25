export const PRODUCTION_URL = 'https://openbase.one'

export const OPENBASE_URL: string = import.meta.env?.VITE_OPENBASE_URL || PRODUCTION_URL

export const RUNTIME_HOSTS = ['https://*.apps.openbase.one/*']

export const CLIENT_ID = 'app_vault_chrome'

export const MANIFEST_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArb26ilzwmuWZdPC5yjaJsr6CxYDFaV104M4ltH4DtSzcrrcm4KNhKV1CCmHOadqf/ycEMladltJhMbtCVfzqlWgjq0EySUYXCeukN2jYdaPtNJcNBWQrNYjEcO7ZIX9vXSAI7eyqo5lvNN1922lptOUfJ+n2W0iusrhwWY+Icqr8Bhy9EJSkwxhRQLe9FhmWDxvINC97GP4uzpLj5IZIlKk0csfqY+7qE29bqJLmAs505UgVrRFd4CPby1Tll2p5L8AY83Q8sAox5PPwz7LNtpq4JnlXxiT/JOJbitjPIDfLiAY3TdwEuyD9RLC/GJ+J9JdYIsNDrpe/dwsTDauWTQIDAQAB'

export const IDLE_CHOICES = [1, 5, 10, 30, 60, 240] as const
export const CLIPBOARD_CHOICES = [30, 90, 180, 0] as const
export type Settings = { idleMinutes: (typeof IDLE_CHOICES)[number]; clipboardSeconds: (typeof CLIPBOARD_CHOICES)[number] }
export const DEFAULT_SETTINGS: Settings = { idleMinutes: 5, clipboardSeconds: 90 }
