const en = {
  relationTwoWay: 'Show on {database}',
  relationTwoWayHint: 'Adds a relation there that lists the rows linking to each of its rows. Both sides stay in step; turning it off keeps both properties.',
  relationTwoWayName: 'Name of the property there',
  rowsWindow: 'Rows {from}–{to} of {total}',
  rowsNext: 'Next {n} rows',
  rowsPrevious: 'Previous rows',
  dashboardSourceHint: 'Views of this database and of its other data sources. The dashboard\'s filters apply to another database where it has a property of the same name and type.',
  mixSources: 'Show rows of every data source',
  mixedReadOnly: 'This row belongs to another data source; open it to change it.',
}

export type MoreWords = typeof en

export const moreWords = { en }
