import { usePeople } from '@openbase/app-sdk/react'
import { Table as ShellTable, useShellContext, type TableProps } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { MEMBER, phoneRows } from '../shared/phone'

/** Time's tables: the shell's table, with rows a phone can read. */
export function Table(props: TableProps) {
  const phone = useShellContext().formFactor === 'phone'
  const ids = phone ? props.columns.filter((c) => c.type === 'person').flatMap((c) => props.rows.map((r) => r[c.key]).filter((v): v is string => typeof v === 'string' && MEMBER.test(v))) : []
  const people = usePeople(app, { ids })
  if (!phone) return <ShellTable {...props} />
  return <ShellTable {...props} rows={phoneRows(props.columns, props.rows, people.name)} />
}
