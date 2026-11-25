import { MANIFEST_KEY, PRODUCTION_URL, RUNTIME_HOSTS } from './config'

export function manifest(version: string, openbaseUrl = PRODUCTION_URL): chrome.runtime.ManifestV3 {
  const origin = new URL(openbaseUrl)
  const own = `${origin.protocol}//${origin.hostname}/*`
  return {
    manifest_version: 3,
    name: '__MSG_name__',
    short_name: '__MSG_shortName__',
    description: '__MSG_description__',
    default_locale: 'en',
    version,
    minimum_chrome_version: '116',
    key: MANIFEST_KEY,
    permissions: ['storage', 'idle', 'alarms', 'offscreen', 'identity', 'scripting', 'activeTab', 'clipboardWrite', 'clipboardRead'],
    host_permissions: [...new Set([`${PRODUCTION_URL}/*`, ...RUNTIME_HOSTS, own])],
    background: { service_worker: 'background.js', type: 'module' },
    action: { default_popup: 'popup.html', default_title: '__MSG_name__' },
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
  }
}
