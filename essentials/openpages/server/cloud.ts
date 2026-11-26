import { OpenBaseError } from '@openbase/app-sdk/server'
import type { CellLink } from '../openbase.app'
import { cloudConnectorOf, cloudName } from '../shared/cloud-files'
import type { Ctx } from './engine'

export type CloudFile = {
  state: 'found' | 'not_connected' | 'no_access' | 'unsupported'
  connector: string | null
  url: string
  name: string
  kind: 'file' | 'folder'
  mediaType: string | null
  owner: string | null
  modifiedAt: string | null
  size: number | null
}

export function cloudUrl(raw: string): string {
  const given = raw.trim()
  let url: URL
  try {
    url = new URL(given)
  } catch {
    throw new OpenBaseError(422, 'invalid', 'A cloud file is a link starting with https://', ['url'])
  }
  if (url.protocol !== 'https:' || url.username || url.password || given.length > 2_048) throw new OpenBaseError(422, 'invalid', 'A cloud file is a link starting with https://', ['url'])
  url.hash = ''
  return url.toString()
}

export async function readCloudFile(ctx: Ctx, raw: string): Promise<CloudFile> {
  const url = cloudUrl(raw)
  const blank = { url, name: cloudName(url), kind: 'file' as const, mediaType: null, owner: null, modifiedAt: null, size: null }
  const answer = await ctx.remoteFiles.read({ url })
  if (answer.state === 'found') {
    const f = answer.file
    return { state: 'found', connector: f.connector, url, name: f.name, kind: f.kind, mediaType: f.mediaType, owner: f.owner, modifiedAt: f.modifiedAt, size: f.size }
  }
  return { ...blank, state: answer.state, connector: answer.state === 'unsupported' ? cloudConnectorOf(url) : answer.connector }
}

export async function cloudLink(ctx: Ctx, raw: string): Promise<CellLink> {
  const read = await readCloudFile(ctx, raw)
  return { url: read.url, connector: read.connector, name: read.name, kind: read.kind, mediaType: read.mediaType }
}
