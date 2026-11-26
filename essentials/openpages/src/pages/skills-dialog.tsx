import { useState } from 'react'
import { Button, Dialog, Form, List, ListItem, Text, TextField } from '@openbase/app-sdk/ui'
import type { SavedSkill } from '../canvas/block-menu'
import type { EditorWords } from '../canvas/words-editor'

type Draft = { id: string | null; name: string; prompt: string }

export function SkillsDialog({ open, words, skills, busy, onSave, onDelete, onClose }: { open: boolean; words: EditorWords; skills: SavedSkill[]; busy: boolean; onSave: (draft: Draft) => Promise<boolean>; onDelete: (id: string) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const save = async () => {
    if (draft && (await onSave(draft))) setDraft(null)
  }
  return (
    <Dialog
      open={open}
      title={words.skills}
      onClose={() => {
        setDraft(null)
        onClose()
      }}
      actions={
        draft ? (
          <>
            <Button variant="ghost" onPress={() => setDraft(null)}>
              {words.cancel}
            </Button>
            <Button variant="primary" loading={busy} onPress={() => void save()}>
              {words.saveSkill}
            </Button>
          </>
        ) : (
          <Button variant="primary" icon="plus" onPress={() => setDraft({ id: null, name: '', prompt: '' })}>
            {words.newSkill}
          </Button>
        )
      }
    >
      {draft ? (
        <Form onSubmit={() => void save()}>
          <TextField label={words.skillName} value={draft.name} required autoFocus onChange={(name) => setDraft({ ...draft, name })} />
          <TextField label={words.skillPrompt} value={draft.prompt} required multiline onChange={(prompt) => setDraft({ ...draft, prompt })} />
        </Form>
      ) : skills.length ? (
        <List>
          {skills.map((skill) => (
            <ListItem
              key={skill.id}
              title={skill.name}
              subtitle={skill.prompt}
              icon="sparkles"
              menu={[
                { id: 'edit', label: words.editSkill, icon: 'edit' },
                { id: 'delete', label: words.deleteSkill, icon: 'trash', tone: 'danger' },
              ]}
              onPress={() => setDraft({ id: skill.id, name: skill.name, prompt: skill.prompt })}
              onMenuSelect={(id) => (id === 'delete' ? onDelete(skill.id) : setDraft({ id: skill.id, name: skill.name, prompt: skill.prompt }))}
            />
          ))}
        </List>
      ) : (
        <Text tone="muted">{words.noSkills}</Text>
      )}
    </Dialog>
  )
}
