import { defineApp, defineCollection, f } from '@openbase/app-sdk'

export const profiles = defineCollection({
  label: "Encrypted member keys", titles: { de: 'Verschlüsselte Mitgliederschlüssel', pl: 'Zaszyfrowane klucze członków', nb: 'Krypterte medlemsnøkler' },
  classification: "personal",
  access: {"owner": "person", "read": ["owner"], "write": ["owner"]},
  unique: [["person"]],
  writes: 'actions',
  fields: {
    person: f.person({"required": true}),
    salt: f.string({"required": true, "maxLength": 128}),
    encryptedPrivateKey: f.string({ required: true, maxLength: 4096 }),
    keyVersion: f.number({"required": true, "integer": true, "min": 1}),
  },
})

export const publicKeys = defineCollection({
  label: "Member public keys", titles: { de: 'Öffentliche Schlüssel der Mitglieder', pl: 'Klucze publiczne członków', nb: 'Offentlige nøkler for medlemmer' },
  classification: "personal",
  access: {"owner": "person", "read": ["members"], "write": ["owner"]},
  unique: [["person"]],
  writes: 'actions',
  fields: {
    person: f.person({"required": true}),
    publicKey: f.string({"required": true, "maxLength": 4096}),
    keyVersion: f.number({"required": true, "integer": true, "min": 1}),
  },
})

export const vaults = defineCollection({
  label: "Vaults", titles: { de: 'Tresore', pl: 'Sejfy', nb: 'Hvelv' },
  classification: "personal",
  access: {"owner": "owner", "read": ["owner", "field:editors", "field:viewers"], "write": ["owner", "field:editors"]},
  unique: [["keyId"], ["personalOwner"]],
  writes: 'actions',
  trash: { purgeAfterDays: 30 },
  fields: {
    owner: f.person({"required": true}),
    kind: f.enum(["personal", "shared"] as const, {"required": true}),
    personalOwner: f.person({}),
    editors: f.people({}),
    viewers: f.people({}),
    encryptedName: f.string({"required": true, "maxLength": 4096}),
    deletionPending: f.boolean({}),
    recoveryUntil: f.string({ maxLength: 40, access: { read: ['owner'] } }),
    recoveryGrant: f.string({ maxLength: 4096, access: { read: ['owner'] } }),
    keyVersion: f.number({"required": true, "integer": true, "min": 1}),
    rotationRequired: f.boolean({"required": true}),
    pendingKeyVersion: f.number({"integer": true, "min": 1}),
    keyId: f.string({"required": true, "maxLength": 36}),
  },
})

// Stores only the cleanup deadline and opaque vault ID. No key material
// or name is available to the maintenance actor through this collection.
export const vaultPurgeJobs = defineCollection({
  label: 'Vault cleanup',
  titles: { de: 'Tresorbereinigung', pl: 'Czyszczenie sejfów', nb: 'Hvelvopprydding' },
  classification: 'personal',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['vault']],
  writes: 'actions',
  trash: { purgeAfterDays: 1 },
  fields: {
    owner: f.person({ required: true }),
    // Not a ref: the platform can purge a small tree before this job runs.
    vault: f.string({ required: true, maxLength: 36 }),
    due: f.string({ required: true, maxLength: 40 }),
    started: f.boolean({}),
  },
})

export const keyGrants = defineCollection({
  label: "Encrypted vault keys", titles: { de: 'Verschlüsselte Tresorschlüssel', pl: 'Zaszyfrowane klucze sejfów', nb: 'Krypterte hvelvnøkler' },
  classification: "personal",
  access: {"read": ["app"], "write": ["app"], "inherit": ["vault"]},
  unique: [["vault", "recipient", "keyVersion"]],
  writes: 'actions',
  fields: {
    vault: f.ref("vaults", {"required": true}),
    recipient: f.person({"required": true}),
    wrappedKey: f.string({"required": true, "maxLength": 4096}),
    keyVersion: f.number({"required": true, "integer": true, "min": 1}),
    sender: f.person({"required": true}),
  },
})

export const items = defineCollection({
  label: "Encrypted items", titles: { de: 'Verschlüsselte Einträge', pl: 'Zaszyfrowane pozycje', nb: 'Krypterte elementer' },
  classification: "personal",
  access: {"read": ["app"], "write": ["app"], "inherit": ["vault"]},
  unique: [["vault", "keyId"]],
  writes: 'actions',
  // Keep the existing manual restore behavior; no automatic purge period.
  trash: {},
  fields: {
    vault: f.ref("vaults", {"required": true}),
    linkId: f.string({ maxLength: 36 }),
    contentModifiedAt: f.string({ maxLength: 40 }),
    attachmentRecord: f.string({ maxLength: 36 }),
    attachmentDescriptor: f.string({ maxLength: 4096 }),
    payload: f.string({"required": true, "maxLength": 10000}),
    keyVersion: f.number({"required": true, "integer": true, "min": 1}),
    keyId: f.string({"required": true, "maxLength": 36}),
  },
})

export const attachments = defineCollection({
  label: 'Encrypted attachments', titles: { de: 'Verschlüsselte Anhänge', pl: 'Zaszyfrowane załączniki', nb: 'Krypterte vedlegg' },
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['item'] },
  unique: [['item']],
  writes: 'actions',
  trash: { purgeAfterDays: 1 },
  fields: {
    item: f.ref('items', { required: true, onDelete: 'restrict' }),
    // The true plaintext limit is 10 MiB. The file service sees the larger
    // envelope (nonce + authentication tag), not the original file.
    blob: f.file({ required: true, accept: ['application/octet-stream'], maxSizeMb: 11, sessionOnly: true }),
  },
})

export const preferences = defineCollection({
  label: "Vault preferences", titles: { de: 'Tresoreinstellungen', pl: 'Preferencje sejfu', nb: 'Hvelvinnstillinger' },
  classification: "personal",
  access: {"owner": "person", "read": ["owner"], "write": ["owner"]},
  unique: [["person"]],
  writes: 'actions',
  fields: {
    person: f.person({"required": true}),
    sortBy: f.enum(["title", "modified", "created", "recent"] as const, {"required": true}),
    ascending: f.boolean({"required": true}),
    idleMinutes: f.number({"required": true, "integer": true, "min": 1, "max": 240}),
    recent: f.string({"maxLength": 10000}),
  },
})

export const cliKeys = defineCollection({
  label: 'Command-line access keys', titles: { de: 'Zugriffsschlüssel der Kommandozeile', pl: 'Klucze dostępu wiersza poleceń', nb: 'Tilgangsnøkler for kommandolinjen' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['keyId']],
  writes: 'actions',
  trash: { purgeAfterDays: 1 },
  fields: {
    person: f.person({ required: true }),
    keyId: f.string({ required: true, maxLength: 36 }),
    label: f.string({ required: true, maxLength: 80 }),
    vaults: f.text({ required: true, maxLength: 20000 }),
    expiresAt: f.string({ required: true, maxLength: 40 }),
  },
})

export const shares = defineCollection({
  label: "Shared links", titles: { de: 'Geteilte Links', pl: 'Udostępnione linki', nb: 'Delte lenker' },
  classification: "internal",
  links: true,
  opens: "/s/:id",
  access: {"read": ["app"], "write": ["app"], "inherit": ["vault"]},
  writes: 'actions',
  trash: { purgeAfterDays: 1 },
  fields: {
    vault: f.ref("vaults", {"required": true}),
    item: f.string({"required": true, "maxLength": 36, "access": {"read": ["members"]}}),
    keyId: f.string({"required": true, "maxLength": 36}),
    payload: f.text({"required": true, "maxLength": 14000}),
    expiresAt: f.string({"required": true, "maxLength": 40}),
  },
})

export default defineApp({ name: 'Vault', description: 'Personal and shared encrypted vaults', icon: 'lock', color: 'blue', collections: { profiles, publicKeys, vaults, vaultPurgeJobs, keyGrants, items, attachments, preferences, cliKeys, shares }, desktop: { name: 'Vault', program: true, targets: ['macos-universal'] }, clients: [{ id: 'chrome', name: 'Vault for Chrome', redirectUris: ['https://ckphgbcdlfdeknoepoemikedjbnffpfn.chromiumapp.org/'] }] })
