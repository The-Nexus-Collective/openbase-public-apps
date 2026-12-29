import { fillTemplate, type Locale } from './catalog'
import { mailStrings } from './mail-strings'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export type MailContent = { subject: string; text: string; html: string }

/** The mail of a card: a short note and a button to the recipient's own link; campaigns add who sends it and how to unsubscribe. */
export function composeMail(opts: {
  language: Locale
  subject: string
  body: string
  button: string
  link: string
  accent: string
  sender: string
  unsubscribe: string | null
}): MailContent {
  const m = mailStrings(opts.language)
  const paragraphs = opts.body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const footer = opts.unsubscribe ? fillTemplate(m.campaignFooter, { SENDER: opts.sender }) : fillTemplate(m.personalFooter, { SENDER: opts.sender })
  const text = [...paragraphs, '', `${opts.button}: ${opts.link}`, '', '—', footer, ...(opts.unsubscribe ? [`${m.unsubscribe}: ${opts.unsubscribe}`] : [])].join('\n')
  const html = `<!doctype html><html lang="${esc(opts.language)}"><body style="margin:0;background:#f6f1e8;padding:28px 12px;font-family:Georgia,'Times New Roman',serif;color:#2b2118">
<div style="max-width:560px;margin:0 auto;background:#fffdf8;border-radius:18px;padding:36px 32px;box-shadow:0 8px 30px rgba(80,50,20,.08)">
${paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:17px;line-height:1.6">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
<p style="margin:28px 0 8px;text-align:center"><a href="${esc(opts.link)}" style="display:inline-block;background:${esc(opts.accent)};color:#ffffff;text-decoration:none;font-family:Helvetica,Arial,sans-serif;font-weight:600;font-size:16px;padding:14px 26px;border-radius:999px">${esc(opts.button)}</a></p>
</div>
<p style="max-width:560px;margin:18px auto 0;text-align:center;font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#8a7a68">${esc(footer)}${opts.unsubscribe ? `<br><a href="${esc(opts.unsubscribe)}" style="color:#8a7a68">${esc(m.unsubscribe)}</a>` : ''}</p>
</body></html>`
  return { subject: opts.subject, text, html }
}

type MailSend = { token: string; name?: string | null; emailAddress?: string | null; values?: Record<string, string> | null }
type MailCard = { language?: Locale | null; senderName?: string | null; signature?: string | null; sealColor?: string | null }
type MailCampaign = { name: string; subject?: string | null; body?: string | null; button?: string | null; accent?: string | null; fallbacks?: Record<string, string> | null }

/** Placeholders of one recipient: their snapshot values and the built-in ones. */
export function valuesOf(send: MailSend): Record<string, string> {
  return { ...(send.values ?? {}), EMAIL: send.emailAddress ?? '' }
}

export function campaignMail(campaign: MailCampaign, card: MailCard, send: MailSend, base: string): MailContent {
  const language = (send.values?.LANGUAGE as Locale | undefined) ?? card.language ?? 'de'
  const m = mailStrings(language)
  const values = valuesOf(send)
  const fallbacks = campaign.fallbacks ?? {}
  return composeMail({
    language,
    subject: fillTemplate(campaign.subject?.trim() || m.campaignSubject, values, fallbacks),
    body: fillTemplate(campaign.body?.trim() || m.campaignBody, values, fallbacks),
    button: campaign.button?.trim() || m.button,
    link: `${base}/k/${send.token}`,
    accent: campaign.accent && /^#[0-9a-f]{6}$/i.test(campaign.accent) ? campaign.accent : '#b85338',
    sender: card.senderName?.trim() || campaign.name,
    unsubscribe: `${base}/u/${send.token}`,
  })
}

export function personalMail(card: MailCard, send: MailSend, base: string, note: { subject?: string; text?: string }): MailContent {
  const language = card.language ?? 'de'
  const m = mailStrings(language)
  const sender = card.senderName?.trim() || card.signature?.trim() || ''
  const name = send.name?.trim() ?? ''
  return composeMail({
    language,
    subject: note.subject?.trim() || (sender ? fillTemplate(m.personalSubjectFrom, { SENDER: sender }) : m.personalSubject),
    body: note.text?.trim() || fillTemplate(name ? m.personalBodyNamed : m.personalBody, { NAME: name, SENDER: sender }),
    button: m.button,
    link: `${base}/k/${send.token}`,
    accent: card.sealColor && /^#[0-9a-f]{6}$/i.test(card.sealColor) ? card.sealColor : '#b85338',
    sender: sender || m.someone,
    unsubscribe: null,
  })
}
