import { fillFrame } from './fill-frame'
import { matches, service, type Site } from './matching'

export type Frame = { documentId: string; url: string }
export type Credentials = { sites: Site[]; username: string; password: string }

export function framesFor(frames: Frame[], sites: Site[]): Array<Frame & { origin: string }> {
  return frames.flatMap((frame) => {
    const page = service('url', frame.url)
    return page && sites.some((s) => matches(s, page)) ? [{ ...frame, origin: new URL(frame.url).origin }] : []
  })
}

export function frameUrl(): string {
  return location.href
}

export type Scripting = Pick<typeof chrome.scripting, 'executeScript'>

export async function fillTab(scripting: Scripting, tabId: number, credentials: Credentials): Promise<number> {
  const probes = await scripting.executeScript({ target: { tabId, allFrames: true }, func: frameUrl })
  const frames = framesFor(
    probes.flatMap((p) => (typeof p.result === 'string' && p.documentId ? [{ documentId: p.documentId, url: p.result }] : [])),
    credentials.sites,
  )
  let filled = 0
  for (const frame of frames) {
    const [result] = await scripting.executeScript({
      target: { tabId, documentIds: [frame.documentId] },
      func: fillFrame,
      args: [frame.origin, credentials.username, credentials.password],
    })
    filled += typeof result?.result === 'number' ? result.result : 0
  }
  return filled
}
