import { useState } from 'react'
import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, List, ListItem, notify, PeopleField, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Strings } from '../i18n'
import { errorText } from '../shared'

type SpaceType = 'open' | 'closed' | 'private'
type Access = 'none' | 'view' | 'comment' | 'edit' | 'full'
type Role = 'owner' | 'member'
type Members = { members: { person: string; role: Role }[]; type: SpaceType; access: Access; manage: boolean; role: Role | null }

const TYPES: SpaceType[] = ['open', 'closed', 'private']
const ACCESS: Access[] = ['full', 'edit', 'comment', 'view', 'none']

export function SpaceSettings({ t, space, onClose }: { t: Strings; space: string | null; onClose: () => void }) {
  const people = usePeople(app)
  const data = useReadAction<Members>(app, 'spaceMembers', space ? { id: space } : null, { collections: ['spaceMembers', 'pages'] })
  const setType = useAction(app, 'setSpaceType')
  const setAccess = useAction(app, 'setSpaceAccess')
  const setMember = useAction(app, 'setSpaceMember')
  const leave = useAction(app, 'leaveSpace')
  const join = useAction(app, 'joinSpace')
  const [adding, setAdding] = useState<string[]>([])
  const [role, setRole] = useState<Role>('member')

  const run = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      data.refresh()
      if (done) void notify(done)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }
  const info = data.data
  const manage = info?.manage === true

  return (
    <Dialog
      open={space !== null}
      title={t.spaceSettings}
      onClose={onClose}
      actions={
        <>
          {info && !info.role && info.type === 'open' ? <Button variant="ghost" icon="add" loading={join.loading} label={t.joinSpace} onPress={() => space && void run(() => join.run({ id: space }), t.joinedSpace)} /> : null}
          {info?.role ? <Button variant="ghost" icon="logout" loading={leave.loading} label={t.leaveSpace} onPress={() => space && void run(() => leave.run({ id: space }), t.leftSpace).then(onClose)} /> : null}
          <Button variant="primary" onPress={onClose}>
            {t.close}
          </Button>
        </>
      }
    >
      {space && info ? (
        <Stack gap="md">
          <Select
            label={t.spaceTypeLabel}
            value={info.type}
            disabled={!manage}
            options={TYPES.map((type) => ({ value: type, label: t[`spaceType_${type}`], description: t[`spaceTypeHint_${type}`] }))}
            onChange={(type) => void run(() => setType.run({ id: space, type }), t.spaceSaved)}
          />
          {info.type === 'open' ? (
            <Select
              label={t.everyone}
              value={info.access}
              disabled={!manage}
              options={ACCESS.map((a) => ({ value: a, label: a === 'none' ? t.everyone_none : t[`everyone_${a}`] }))}
              onChange={(access) => void run(() => setAccess.run({ id: space, access }), t.spaceSaved)}
            />
          ) : null}
          {info.members.length === 0 ? (
            <EmptyState icon="users" title={t.noSpaceMembers} />
          ) : (
            <List>
              {info.members.map((m) => (
                <ListItem
                  key={m.person}
                  person={m.person}
                  title={people.name(m.person)}
                  meta={t[`spaceRole_${m.role}`]}
                  {...(manage
                    ? {
                        menu: [
                          m.role === 'owner' ? { id: 'member', label: t.makeMember, icon: 'user' as const } : { id: 'owner', label: t.makeOwner, icon: 'user' as const },
                          { id: 'remove', label: t.removeFromSpace, icon: 'trash' as const, tone: 'danger' as const },
                        ],
                        onMenuSelect: (choice: string) => void run(() => setMember.run({ id: space, person: m.person, ...(choice === 'remove' ? {} : { role: choice }) }), t.spaceSaved),
                      }
                    : {})}
                />
              ))}
            </List>
          )}
          {manage ? (
            <Stack direction="horizontal" gap="sm" align="end">
              <PeopleField label={t.addMembers} value={adding} onChange={setAdding} />
              <Select label={t.spaceRole_member} value={role} options={(['member', 'owner'] as const).map((r) => ({ value: r, label: t[`spaceRole_${r}`] }))} onChange={(r) => setRole(r === 'owner' ? 'owner' : 'member')} />
              <Button
                disabled={adding.length === 0}
                loading={setMember.loading}
                label={t.addToSpace}
                onPress={() =>
                  void run(async () => {
                    for (const person of adding) await setMember.run({ id: space, person, role })
                    setAdding([])
                  }, t.spaceSaved)
                }
              />
            </Stack>
          ) : (
            <Text tone="muted">{t[`spaceTypeHint_${info.type}`]}</Text>
          )}
        </Stack>
      ) : null}
    </Dialog>
  )
}
