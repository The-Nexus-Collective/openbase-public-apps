// Writes emoji-names.json: Slack's names for emoji, as [name, emoji] pairs. The server
// (`shared/teams.ts`) and the native apps' engine (`desktop/engine/src/emoji.rs`) both read it.
// The names people use most come first, as the suggestions after `:` show them first; then
// every emoji of emoji-mart's data (Slack's names, MIT), in its categories' order, and its
// older names. Run from the repository root: node essentials/openteams/shared/emoji-names.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const data = JSON.parse(readFileSync(new URL('../../../node_modules/@emoji-mart/data/sets/15/native.json', import.meta.url), 'utf8'))

const POPULAR = [
  ['+1', '👍'], ['thumbsup', '👍'], ['-1', '👎'], ['thumbsdown', '👎'], ['heart', '❤️'], ['joy', '😂'],
  ['tada', '🎉'], ['eyes', '👀'], ['pray', '🙏'], ['fire', '🔥'], ['white_check_mark', '✅'], ['rocket', '🚀'],
  ['100', '💯'], ['clap', '👏'], ['raised_hands', '🙌'], ['ok_hand', '👌'], ['muscle', '💪'], ['wave', '👋'],
  ['smile', '😄'], ['slightly_smiling_face', '🙂'], ['wink', '😉'], ['blush', '😊'], ['grinning', '😀'],
  ['smiley', '😃'], ['grin', '😁'], ['laughing', '😆'], ['sweat_smile', '😅'], ['rofl', '🤣'],
  ['thinking_face', '🤔'], ['upside_down_face', '🙃'], ['heart_eyes', '😍'], ['innocent', '😇'],
  ['sunglasses', '😎'], ['star_struck', '🤩'], ['partying_face', '🥳'], ['hugging_face', '🤗'],
  ['relieved', '😌'], ['face_with_rolling_eyes', '🙄'], ['open_mouth', '😮'], ['confused', '😕'],
  ['neutral_face', '😐'], ['disappointed', '😞'], ['cry', '😢'], ['sob', '😭'], ['scream', '😱'],
  ['angry', '😠'], ['rage', '😡'], ['sleeping', '😴'], ['stuck_out_tongue', '😛'],
  ['stuck_out_tongue_winking_eye', '😜'], ['kissing_heart', '😘'], ['broken_heart', '💔'],
  ['point_up', '☝️'], ['sparkles', '✨'], ['star', '⭐'], ['heavy_check_mark', '✔️'], ['x', '❌'],
  ['warning', '⚠️'], ['bulb', '💡'], ['zap', '⚡'], ['coffee', '☕'], ['beers', '🍻'], ['birthday', '🎂'],
  ['gift', '🎁'], ['memo', '📝'], ['calendar', '📆'],
]

const NAME = /^[a-z0-9_+-]{1,40}$/
const pairs = new Map(POPULAR)
for (const category of data.categories) {
  for (const id of category.emojis) {
    const native = data.emojis[id]?.skins[0]?.native
    if (native && NAME.test(id) && !pairs.has(id)) pairs.set(id, native)
  }
}
for (const [alias, id] of Object.entries(data.aliases)) {
  const native = data.emojis[id]?.skins[0]?.native
  if (native && NAME.test(alias) && !pairs.has(alias)) pairs.set(alias, native)
}

const lines = [...pairs].map((pair) => `  ${JSON.stringify(pair)}`)
writeFileSync(new URL('./emoji-names.json', import.meta.url), `[\n${lines.join(',\n')}\n]\n`)
console.log(`${pairs.size} names`)
