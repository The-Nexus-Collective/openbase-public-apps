import { MANIFEST_KEY, PRODUCTION_URL, RUNTIME_HOSTS } from './config'

const PAGES = ['http://*/*', 'https://*/*']
const ICONS = { '16': 'icons/16.png', '32': 'icons/32.png', '48': 'icons/48.png', '128': 'icons/128.png' }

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
    icons: ICONS,
    minimum_chrome_version: '116',
    key: MANIFEST_KEY,
    permissions: ['storage', 'idle', 'alarms', 'offscreen', 'identity', 'scripting', 'activeTab', 'clipboardWrite', 'clipboardRead', 'nativeMessaging'],
    host_permissions: [...new Set([`${PRODUCTION_URL}/*`, ...RUNTIME_HOSTS, own])],
    background: { service_worker: 'background.js', type: 'module' },
    action: { default_popup: 'popup.html', default_title: '__MSG_name__', default_icon: ICONS },
    content_scripts: [
      { matches: PAGES, js: ['content.js'], all_frames: true, run_at: 'document_start' },
      { matches: PAGES, js: ['page.js'], run_at: 'document_start', world: 'MAIN' },
    ],
    web_accessible_resources: [{ resources: ['menu.html', 'offer.html', 'passkey.html'], matches: PAGES }],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
  }
}
