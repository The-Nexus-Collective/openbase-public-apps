import type { createClient } from '@openbase/app-sdk/client'
import type { ActionName, Request, Responses } from './dtos'

type Client = Pick<ReturnType<typeof createClient>, 'action'>

export const vaultActions = (client: Client) => <A extends ActionName>(name: A, input: Request<A>): Promise<Responses[A]> => client.action<Responses[A]>(name, input)
