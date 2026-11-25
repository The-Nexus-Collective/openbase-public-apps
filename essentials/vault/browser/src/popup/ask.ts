import type { Answer, Request, Responses } from '../messages'

export class Refused extends Error {}

export async function ask<R extends Request>(message: R): Promise<Responses[R['type']]> {
  const answer = (await chrome.runtime.sendMessage(message)) as Answer<Responses[R['type']]> | undefined
  if (!answer) throw new Refused('failed')
  if (!answer.ok) throw new Refused(answer.error)
  return answer.value
}
