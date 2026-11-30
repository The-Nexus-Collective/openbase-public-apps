import { OpenBaseError, type AccessClient } from '@openbase/app-sdk/server'

export async function requireAnalystOrAdmin(userRole: string, access: AccessClient): Promise<void> {
  if (userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('analyst')) return
  throw new OpenBaseError(403, 'forbidden', 'Only Signals Analysts or workspace admins can run this action.')
}

export function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can configure external origins, webhooks and consent snippets.')
  }
}
