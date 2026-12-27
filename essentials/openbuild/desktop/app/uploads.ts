import { openBuildBridge } from "@opencode/gui-plugins/openbase/store"

/**
 * Where a workspace's attached files go: a hidden folder beside its apps. The agent may only open
 * files in the workspace's folder, and OpenCode's own place for uploads is the computer's temporary
 * folder, which all workspaces share.
 */
export function uploadFolder(serverKey: string) {
  const bridge = openBuildBridge()
  const workspace = bridge?.state()?.workspaces.find((entry) => bridge.serverKey(entry.tenant) === serverKey)

  return workspace?.folder ? `${workspace.folder}/.uploads` : undefined
}
