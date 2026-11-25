type Forwarded = { channel: string; direction: 'request'; message: { id: string } }

let channel: string | undefined

function isRequest(data: unknown): data is Forwarded {
  if (typeof data !== 'object' || data === null) return false
  const value = data as Record<string, unknown>
  return value.channel === channel && value.direction === 'request' && typeof value.message === 'object' && value.message !== null
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return
  const data: unknown = event.data
  if (channel === undefined) {
    if (typeof data === 'object' && data !== null && (data as Record<string, unknown>).vaultProbe === 'hello') {
      const offered = (data as Record<string, unknown>).channel
      if (typeof offered === 'string' && offered.length >= 32) {
        channel = offered
        window.postMessage({ vaultProbe: 'linked', channel }, '*')
      }
    }
    return
  }
  if (!isRequest(data)) return
  const id = data.message.id
  chrome.runtime.sendMessage(data.message).then(
    (reply: unknown) => window.postMessage({ channel, direction: 'reply', id, reply }, '*'),
    (e: unknown) =>
      window.postMessage(
        { channel, direction: 'reply', id, reply: { kind: 'error', name: 'NotAllowedError', message: e instanceof Error ? e.message : 'Vault probe failed' } },
        '*',
      ),
  )
})

window.postMessage({ vaultProbe: 'ready' }, '*')
