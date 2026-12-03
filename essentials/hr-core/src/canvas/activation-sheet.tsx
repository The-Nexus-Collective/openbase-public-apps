import qr from 'qrcode/lib/core/qrcode.js'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'

/** What the dialog hands the sheet; every text is already in the person's language. */
export type SheetProps = { title: string; code: string; link: string; steps: string; valid: string; qrLabel: string; print: string }

/** The QR code of the activation link as one SVG path; the phone app opens `openbase://activate?code=…`. */
function QrCode({ text, label }: { text: string; label: string }) {
  const { modules } = qr.create(text, { errorCorrectionLevel: 'M' })
  const n = modules.size
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.data[y * n + x]) d += `M${x + 4} ${y + 4}h1v1h-1z`
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${n + 8} ${n + 8}`} width={180} height={180} shapeRendering="crispEdges" style={{ background: '#fff' }}>
      <path d={d} fill="#000" />
    </svg>
  )
}

/**
 * The sheet HR hands a person without a mail address (ADR 0063): their
 * name, the one-time code and its QR code, the steps and how long it works,
 * ready to print. Nothing of it is stored.
 */
export function ActivationSheet({ props }: CanvasComponentProps<SheetProps>) {
  if (!props) return null
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: 16, color: '#111', background: '#fff', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
      <strong style={{ fontSize: 18 }}>{props.title}</strong>
      <QrCode text={props.link} label={props.qrLabel} />
      <span style={{ fontSize: 24, fontWeight: 600, letterSpacing: 2, fontFamily: 'ui-monospace, monospace' }}>{props.code}</span>
      <span>{props.steps}</span>
      <span style={{ color: '#555' }}>{props.valid}</span>
      <button type="button" onClick={() => window.print()} style={{ marginTop: 4, padding: '6px 14px' }}>
        {props.print}
      </button>
    </div>
  )
}
