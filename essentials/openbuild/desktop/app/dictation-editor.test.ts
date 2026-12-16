import { expect, jest, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createComposerEditor } from "@/composer/editor/interaction"
import type { ComposerPersistedState } from "@/composer/types"

function setup(initial: Partial<ComposerPersistedState> = {}) {
  return createRoot((dispose) => {
    const store = createStore<ComposerPersistedState>({
      prompt: [
        { type: "file", path: "one", content: "@one", start: 0, end: 4 },
        { type: "text", content: " is ready", start: 4, end: 13 },
        { type: "image", id: "image", filename: "x.png", mime: "image/png", blob: { id: "x", url: "blob:x" } },
      ],
      cursor: 7,
      context: { items: [] },
      ...initial,
    })
    const send = jest.fn()
    const editor = createComposerEditor({
      store,
      commands: () => [],
      context: () => [],
      searchContextFiles: () => [],
      view: { submit: { stopping: () => false, onSubmit: send, onStop: () => {} } },
    })
    return { editor, send, dispose }
  })
}

test("dictation in an empty composer needs no cursor", () => {
  const { editor, send, dispose } = setup({ prompt: [], cursor: undefined })
  try {
    editor.insertDictation("hello")
    expect(editor.value()).toBe("hello")
    expect(send).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test("dictation at a mention boundary preserves the mention", () => {
  const { editor, dispose } = setup({ cursor: 4 })
  try {
    editor.insertDictation("now")
    expect(editor.value()).toBe("@one now is ready")
    expect(editor.parts()[0]).toMatchObject({ type: "file", content: "@one" })
  } finally {
    dispose()
  }
})

test("dictation inserts at the caret without losing a mention or attachment", () => {
  const { editor, send, dispose } = setup()
  try {
    editor.insertDictation("almost")
    expect(editor.value()).toBe("@one is almost ready")
    expect(editor.parts().map((part) => part.type)).toEqual(["file", "text", "image"])
    expect(send).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test("send is blocked until dictation finishes and still requires an explicit submit", () => {
  const { editor, send, dispose } = setup()
  try {
    editor.setDictating(true)
    expect(editor.canSubmit()).toBe(false)
    editor.submit()
    editor.insertDictation("almost")
    editor.setDictating(false)
    expect(send).not.toHaveBeenCalled()
    expect(editor.canSubmit()).toBe(true)
    editor.submit()
    expect(send).toHaveBeenCalledTimes(1)
  } finally {
    dispose()
  }
})
