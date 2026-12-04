import { Table as ShellTable, useShellContext, type TableProps } from '@openbase/app-sdk/ui'
import { phoneRows } from '../shared/phone'

/** Time's tables: the shell's table, with figures a phone can read. */
export function Table(props: TableProps) {
  if (useShellContext().formFactor !== 'phone') return <ShellTable {...props} />
  return <ShellTable {...props} rows={phoneRows(props.columns, props.rows)} />
}
