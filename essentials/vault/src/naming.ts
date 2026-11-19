import type { VaultSession } from './crypto/session'
import { grantedLabel, type VaultLabel } from './sealing'

type Listed = { id: string; owner: string }
export type NamePage = {
  vault: { id: string; owner: string; keyId: string; keyVersion: number; pendingKeyVersion?: number | null; encryptedName: string }
  grants: Array<{ wrappedKey: string; keyVersion: number; sender: string }>
  senderPublicKey: string
}
export type Naming = {
  session: VaultSession
  asked: Set<string>
  trusted: Map<string, string>
  labels: () => Record<string, VaultLabel>
  fetch: (vault: string) => Promise<NamePage>
  current: () => boolean
  remember: (found: Record<string, VaultLabel>) => void
}
const GROUP = 8
const WAIT = 10_000
const within = <T>(answer: Promise<T>, ms: number) => new Promise<T>((yes, no) => {
  const timer = setTimeout(no, ms)
  answer.then(yes, no).finally(() => clearTimeout(timer))
})

export async function nameVaults(vaults: Listed[], n: Naming): Promise<void> {
  const me = n.session.identity()
  const ownerKey = (owner: string) => owner === me.personId ? me.publicKey : n.trusted.get(owner)
  const wanted = vaults.filter((v) => !n.labels()[v.id] && !n.asked.has(v.id) && ownerKey(v.owner))
  wanted.forEach((v) => n.asked.add(v.id))
  const found: Record<string, VaultLabel> = {}
  for (let i = 0; i < wanted.length; i += GROUP) await Promise.all(wanted.slice(i, i + GROUP).map(async (v) => {
    try {
      const page = await within(n.fetch(v.id), WAIT)
      if (!n.current() || page.vault.id !== v.id || page.senderPublicKey !== ownerKey(page.vault.owner)) return
      n.session.observe(page.vault.keyId, page.vault.keyVersion, page.vault.pendingKeyVersion)
      const label = grantedLabel(n.session.identity(), page.vault, page.grants, page.senderPublicKey)
      if (label) found[v.id] = label
    } catch { return }
  }))
  if (!n.current()) return
  const known = n.labels()
  const fresh = Object.fromEntries(Object.entries(found).filter(([id]) => !known[id]))
  if (Object.keys(fresh).length) n.remember(fresh)
}
