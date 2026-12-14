import { useLayoutEffect, useRef } from 'react'
import qr from 'qrcode/lib/core/qrcode.js'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'

export function drawPass(canvas: HTMLCanvasElement, code: string) {
  if (typeof CanvasRenderingContext2D === 'undefined') return
  const context = canvas.getContext('2d')
  if (!context) return
  const { size, data } = qr.create(code, { errorCorrectionLevel: 'M' }).modules
  canvas.width = canvas.height = (size + 8) * 8
  context.scale(8, 8)
  context.fillStyle = '#fff'
  context.fillRect(0, 0, size + 8, size + 8)
  context.fillStyle = '#111'
  data.forEach((v, i) => {
    if (v) context.fillRect(4 + (i % size), 4 + Math.floor(i / size), 1, 1)
  })
}

export function Pass({ props }: CanvasComponentProps<{ code: string; label: string }>) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (ref.current && props?.code) drawPass(ref.current, props.code)
  }, [props?.code])
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={props?.label}
      style={{ display: 'block', width: 174, height: 174, borderRadius: 14, margin: '0 auto', imageRendering: 'pixelated' }}
    />
  )
}
