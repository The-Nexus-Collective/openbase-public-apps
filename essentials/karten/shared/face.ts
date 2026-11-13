import {
  COLOR,
  SEAL_COLORS,
  type Align,
  type BackFont,
  type BackLayout,
  type BackPlacement,
  type BackSize,
  type CardKind,
  type EdgeId,
  type FormatId,
  type Ink,
  type Locale,
  type PageShadow,
  type SceneId,
} from './catalog'

export type BackFace = {
  enabled: boolean
  layout: BackLayout
  font: BackFont
  ink: Ink
  size: BackSize
  placement: BackPlacement
  align: Align
  spacing: number
  varied: boolean
  paper: string
  logo: boolean
}

/** What the back and the shared page draw from; the front is a picture. */
export type CardFace = {
  format: FormatId
  kind: CardKind
  edges: EdgeId
  language: Locale
  back: BackFace
  page: { scene: SceneId; seal: string; sender: string; shadow: PageShadow; tilt: boolean }
  message?: string
  signature?: string
}

type CardLike = {
  format: FormatId
  kind: CardKind
  edges?: EdgeId | null
  language?: Locale | null
  backEnabled?: boolean | null
  backLayout?: BackLayout | null
  backFont?: BackFont | null
  backInk?: Ink | null
  backSize?: BackSize | null
  backPlacement?: BackPlacement | null
  backAlign?: Align | null
  backSpacing?: number | null
  backVaried?: boolean | null
  backPaper?: string | null
  scene?: SceneId | null
  sealColor?: string | null
  senderName?: string | null
  pageShadow?: PageShadow | null
  pageTilt?: boolean | null
}

export function backOf(card: CardLike, logo = false): BackFace {
  return {
    enabled: card.backEnabled ?? false,
    layout: card.backLayout ?? 'clean',
    font: card.backFont ?? 'handwriting',
    ink: card.backInk ?? 'blue',
    size: card.backSize ?? 'medium',
    placement: card.backPlacement ?? 'top',
    align: card.backAlign ?? 'left',
    spacing: card.backSpacing ?? 1,
    varied: card.backVaried ?? false,
    paper: card.backPaper && COLOR.test(card.backPaper) ? card.backPaper : '#fffdf6',
    logo,
  }
}

export function faceOf(card: CardLike, opts: { logo: boolean }): CardFace {
  return {
    format: card.format,
    kind: card.kind,
    edges: card.edges ?? 'sm',
    language: card.language ?? 'de',
    back: backOf(card, opts.logo),
    page: { scene: card.scene ?? 'paper', seal: card.sealColor && COLOR.test(card.sealColor) ? card.sealColor : SEAL_COLORS[0], sender: card.senderName?.trim() ?? '', shadow: card.pageShadow ?? 'soft', tilt: card.pageTilt ?? true },
  }
}
