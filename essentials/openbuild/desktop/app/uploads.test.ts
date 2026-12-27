import { expect, test } from "bun:test"
import { provideOpenBuildBridge, type BridgeWorkspace, type OpenBuildBridge } from "@opencode/gui-plugins/openbase/store"
import { uploadFolder } from "./uploads"

const workspace = (tenant: string, folder?: string) => ({ tenant, folder }) as BridgeWorkspace

test("an attached file goes to the folder of the workspace it is sent in", () => {
  const workspaces = [workspace("t1", "/home/mia/OpenBuild/acme"), workspace("t2", "/home/mia/OpenBuild/beta"), workspace("t3")]
  provideOpenBuildBridge({
    state: () => ({ workspaces }),
    serverKey: (tenant: string) => `openbase:${tenant}`,
  } as unknown as OpenBuildBridge)

  expect(uploadFolder("openbase:t2")).toBe("/home/mia/OpenBuild/beta/.uploads")
  expect(uploadFolder("openbase:t3")).toBeUndefined()
  expect(uploadFolder("local")).toBeUndefined()
})
