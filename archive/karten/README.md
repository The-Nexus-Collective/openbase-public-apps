# Karten

Archived source for the withdrawn OpenBase.one greeting cards app, outside the Essentials publication pipeline. Personal greeting cards and card campaigns, after [karten.ai](https://karten.ai).
A person starts a card for someone in their address book, for an occasion or
for a campaign: an illustration from their own idea, or their own photos in a
frame layout. They pick a format (A6, DIN long, maxi or square, upright or
across), a style (from watercolour to stained glass), a tone, a composition and
a border, and may add reference pictures. An art director prompt on the text
model plans the scene (`server/prompts.ts`), the image model paints it.
Everything here is experimental.

## Versions, areas and photos

Every painting is a numbered row in `artworks`, painted in the `artwork`
trigger so the person can close the app meanwhile. A change in words paints a
new version of the whole picture from the shown one (`reviseArtwork`); any
finished version can be put back (`chooseArtwork`). `repaintArea` takes a mask
the person brushed in the canvas and paints only that area; the result waits
until the canvas has set the area into the version it changes (`finishArea`),
so the rest of the picture stays exactly as it was. A photo card keeps its
photos as taken (`photos`, one per frame of the layout) and
`paintSurroundings` paints only around the frames. A failed version says why
(`limit` when the workspace has used up its AI budget) and the card keeps the
one before.

## Front, back and downloads

The front carries layers (`elements`): text with font, colour, outline, shadow
and backdrop, emoji and the logo, dragged and sized on the canvas stage and
ordered with `arrangeElement`. The back is printed or handwritten (several
hands, ink colours, varied letters), with a signature, a layout (plain, lined
or postcard with stamp box and address) and paper. The AI drafts the message
(`suggestMessage`), it never saves it. The canvas (`src/canvas`) draws front and
back, flips the card and writes PNG files and a print PDF at 300 dpi.

## Links, recipients and mail

`publishCard` freezes the front as drawn into `publications`; every recipient
(`sends`) gets an own 256-bit link `/k/<token>` and may get an own message on
the back. A password guards all links of a card. The public `sharedCard` action
returns signed file links and that recipient's back, nothing else; the page
opens with an envelope and a seal and lets the visitor flip the card. Stopping
or deleting closes the links.

Mail leaves from a shared mailbox the app is a member of: an admin adds the app
to one in the Mail app, `checkMailSenders` has the app look again and note it in
`senders`. `mailCard` sends now or at a planned time (`mailOut` trigger) and
`cancelMail` stops a planned mail.

## Campaigns

People with the Campaigns role keep company `contacts` with `groups` and own
fields, imported from CSV (`importContacts`: an email column is required, known
addresses are skipped, invalid rows reported). A campaign has one card, an
audience from contacts and groups, and a message template with placeholders
such as `{FIRST_NAME}` and fallbacks. `releaseCampaign` publishes the card and
fills every recipient's back; after that audience and messages stay as they
were. `sendTestMail` sends the first recipient's mail to the sending mailbox;
`scheduleCampaign` plans the mails in batches only after the sender confirmed
consent, never to contacts marked for no mail or to addresses that unsubscribed
(`optOuts`, written by the public `unsubscribe` action from the link in every
mail). Sending can pause, resume, stop and retry failed mails.

## Address book and occasions

`recipients` hold the people with language, relationship, interests and
address; `occasions` hold birthdays, anniversaries and one-off dates. Each
occasion plans a timer some days ahead (`server/reminders.ts`); the reminder
notifies the owner and yearly occasions plan the next year. Cards, the address
book and occasions are private to the person who made them.

## Not in this version

Credits and payment (the workspace's AI budget applies) and printed post. The
UI speaks German and English; Polish and Norwegian are in the store page.

## Development

```
npm install
npm test        # through the essentials harness: tsx scripts/essentials/test.ts karten
npm run build
```

Store images: `npx tsx scripts/essentials/store-shots/karten.mts <karten-ai checkout>`.
