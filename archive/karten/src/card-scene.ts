import { useMemo } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import type { FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { faceOf } from '../shared/face'
import type { CardCanvasProps } from './canvas/card'
import type { FrontScene, Layer } from './canvas/draw'
import { CAMPAIGNS_QUERY, type ArtworkRow, type CampaignRow, type CardRow, type ElementRow, type PhotoRow } from './data'

export type CardScene = {
  versions: ArtworkRow[]
  shown: ArtworkRow | undefined
  working: ArtworkRow | undefined
  composing: ArtworkRow | undefined
  failed: ArtworkRow | undefined
  status: CardCanvasProps['status']
  elements: ElementRow[]
  photos: PhotoRow[]
  campaign: CampaignRow | undefined
  front: FrontScene
  back: CardCanvasProps['back']
  files: FileRef[]
  canvas: Pick<CardCanvasProps, 'front' | 'back' | 'edges' | 'artwork' | 'photos' | 'logo' | 'status' | 'startedAt'>
}

function layerOf(e: ElementRow): Layer {
  return {
    id: e.id,
    kind: e.kind,
    text: e.text ?? '',
    font: e.font ?? 'serif',
    bold: !!e.bold,
    color: e.color ?? '#283d35',
    size: e.size ?? 0.07,
    x: e.x ?? 0.5,
    y: e.y ?? 0.5,
    width: e.width ?? 0.8,
    align: e.align ?? 'center',
    outline: !!e.outline,
    shadow: !!e.shadow,
    background: e.background ?? null,
    opacity: e.opacity ?? 1,
    order: e.order ?? 0,
  }
}

/** Everything the card canvas draws for a card, live from its records. */
export function useCardScene(card: CardRow | undefined, opts: { message?: string; address?: string | null } = {}): CardScene {
  const id = card?.id ?? '-'
  const { items: versions } = useCollection(app, 'artworks', { where: { card: id }, orderBy: { field: 'number', direction: 'asc' }, limit: 200 })
  const { items: elements } = useCollection(app, 'elements', { where: { card: id }, orderBy: { field: 'order', direction: 'asc' }, limit: 50 })
  const { items: photos } = useCollection(app, 'photos', { where: { card: id }, orderBy: { field: 'slot', direction: 'asc' }, limit: 20 })
  const { items: campaigns } = useCollection(app, 'campaigns', CAMPAIGNS_QUERY)
  const campaign = card?.campaign ? campaigns.find((c) => c.id === card.campaign) : undefined
  return useMemo(() => {
    const shown = versions.find((v) => v.id === card?.artwork && v.status === 'ready' && v.image)
    const working = versions.find((v) => v.status === 'working')
    const composing = versions.find((v) => v.status === 'compose')
    const last = versions[versions.length - 1]
    const failed = last?.status === 'failed' ? last : undefined
    const status: CardCanvasProps['status'] = working || composing ? 'working' : shown ? 'ready' : failed ? 'failed' : 'empty'
    const front: FrontScene = {
      format: card?.format ?? 'a6_portrait',
      kind: card?.kind ?? 'illustration',
      layout: card?.photoLayout ?? 'single',
      frameShape: card?.frameShape ?? 'rect',
      frameBorder: card?.frameBorder ?? 0,
      paperColor: card?.paperColor ?? '#fffdf6',
      paperBorder: card?.paperBorder ?? 0,
      photoBackground: card?.photoBackground ?? 'paper',
      photos: photos.map((p) => ({ slot: p.slot, zoom: p.zoom ?? 1, offsetX: p.offsetX ?? 0, offsetY: p.offsetY ?? 0 })),
      layers: elements.map(layerOf),
    }
    const face = card ? faceOf(card, { logo: !!(card.backLogo && campaign?.logo) }) : null
    const back: CardCanvasProps['back'] = {
      format: front.format,
      back: face?.back ?? faceOf({ format: front.format, kind: front.kind }, { logo: false }).back,
      message: opts.message ?? (card?.campaign ? (campaign?.template ?? '') : (card?.backMessage ?? '')),
      signature: card?.signature ?? '',
      address: opts.address ?? null,
    }
    const artwork = shown?.image ?? null
    const logo = campaign?.logo ?? null
    const photoFiles = photos.map((p) => ({ slot: p.slot, file: p.image }))
    const files = [...(artwork ? [artwork] : []), ...photoFiles.map((p) => p.file), ...(logo ? [logo] : [])]
    return {
      versions,
      shown,
      working,
      composing,
      failed,
      status,
      elements,
      photos,
      campaign,
      front,
      back,
      files,
      canvas: { front, back, edges: card?.edges ?? 'sm', artwork, photos: photoFiles, logo, status, startedAt: working?.createdAt ?? composing?.updatedAt ?? null },
    }
  }, [card, versions, elements, photos, campaign, opts.message, opts.address])
}
