import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'

export type MailCanvasProps = { subject: string; from: string; to: string; html: string; labels: { subject: string; from: string; to: string } }

/** The mail as the recipient sees it: the header lines and the body in a frame of its own, without scripts. */
export function MailCanvas({ props }: CanvasComponentProps<MailCanvasProps>) {
  if (!props) return null
  const row = (label: string, value: string) => (
    <div style={{ display: 'flex', gap: 8, font: '13px system-ui, sans-serif', color: '#4b3d2f' }}>
      <span style={{ width: 64, color: '#8a7a68' }}>{label}</span>
      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>
    </div>
  )
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: '#ffffff', borderRadius: 12, overflow: 'hidden', boxShadow: '0 0 0 1px rgba(60,45,30,0.12)' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(60,45,30,0.1)', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {row(props.labels.from, props.from)}
        {row(props.labels.to, props.to)}
        {row(props.labels.subject, props.subject)}
      </div>
      <iframe title={props.subject} sandbox="" srcDoc={props.html} style={{ flex: 1, border: 0, width: '100%', minHeight: 360 }} />
    </div>
  )
}
