import type { HttpClient, HttpRequest } from '@openbase/app-sdk/server'
import type { Counts, Platform } from '../shared/trends'
import { codeOf } from './util'

/** One post as every source describes it. */
export type FoundPost = {
  platform: Platform
  externalId: string
  url: string
  caption: string
  transcript: string | null
  durationSec: number | null
  postedAt: string | null
  counts: Counts
  creator: FoundCreator | null
}

export type FoundCreator = { handle: string; name: string | null; externalId: string | null; profileUrl: string | null; followers: number | null }

/**
 * `auth`: key refused; `limit`: the provider's own quota or balance is used up; `rate`: slow down;
 * `origin`: not approved; `too_large`: the answer was over 1 MB; `unavailable`: no answer arrived,
 * so a request that starts something may or may not have started it.
 */
export type SourceErrorKind = 'auth' | 'limit' | 'rate' | 'origin' | 'too_large' | 'unavailable' | 'refused' | 'provider'

export class SourceError extends Error {
  constructor(
    message: string,
    readonly kind: SourceErrorKind,
    readonly status: number | null = null,
  ) {
    super(message)
    this.name = 'SourceError'
  }
}

export type HttpAnswer = { status: number; headers: Record<string, string>; body: string }

/** One request; platform refusals become `SourceError`s that name no person and no content. */
export async function send(http: HttpClient, request: HttpRequest, provider: string): Promise<HttpAnswer> {
  try {
    return await http.fetch(request)
  } catch (err) {
    const code = codeOf(err)
    if (code === 'forbidden') throw new SourceError(`${provider}: requests are not approved yet`, 'origin')
    if (code === 'limit') throw new SourceError(`${provider}: the answer was larger than 1 MB`, 'too_large')
    if (code === 'rate_limited') throw new SourceError(`${provider}: too many requests a minute`, 'rate')
    if (code === 'unavailable') throw new SourceError(`${provider}: no answer`, 'unavailable')
    // These two are refused before anything is sent; any other failure may have reached the provider.
    if (code === 'invalid' || code === 'not_found') throw new SourceError(`${provider}: the request was refused (${code})`, 'refused')
    throw new SourceError(`${provider}: no usable answer (${code || 'error'})`, 'unavailable')
  }
}

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown
  } catch {
    return null
  }
}

export function cut(text: string | null | undefined, max: number): string {
  return (text ?? '').slice(0, max)
}
