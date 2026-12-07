import { useCallback, useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import app from '../openbase.app'

export function useCall<O = unknown, I = unknown>(name: string) {
  const client = useClient(app)
  const [data, setData] = useState<O | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const run = useCallback(
    async (input?: I, options?: { key?: string }) => {
      setLoading(true)
      setError(null)
      try {
        const result = await client.action<O>(name, input ?? {}, options)
        setData(result)
        return result
      } catch (err) {
        setError(err as Error)
        throw err
      } finally {
        setLoading(false)
      }
    },
    [client, name],
  )
  return { run, data, loading, error }
}
