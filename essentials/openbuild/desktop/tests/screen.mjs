import { Module } from 'node:module'

/** OpenCode's nodes as plain objects, so a test reads what a screen drew. Import it before the screen. */
const node = (kind) => (...args) => {
  const children = Array.isArray(args.at(-1)) ? args.pop() : []
  const text = typeof args[0] === 'string' ? args.shift() : undefined
  return { kind, text, props: args[0] ?? {}, children: children.filter(Boolean) }
}
const load = Module._load
Module._load = (name, ...rest) => (name === '@opencode/ui' ? new Proxy({}, { get: (_, kind) => node(kind) }) : load(name, ...rest))

export const all = (from) => [from, ...from.children.flatMap(all)]

/** Draws again only for another version, as OpenCode's `view.Memo` does. */
export function memo() {
  const held = {}
  return { Memo: (key, version, draw) => (held[key]?.version === version ? held[key] : (held[key] = { version, drawn: draw() })).drawn }
}
