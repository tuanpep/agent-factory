import { expect, test } from "bun:test"
import { Tool } from "@xone/agent/tool"
import { Packs } from "@xone/tools/packs"

import { Contributed } from "../src/contributed"

const packs = [...Packs.standard({ workspaceDir: "." }), ...Contributed.all()]

test("no contributed pack takes a name that is in use", () => {
  // `mcp` is the pack the server makes from the MCP servers of xone.json.
  const names = ["mcp", ...packs.map((pack) => pack.name)]
  expect(names).toEqual([...new Set(names)])
})

test("no contributed tool takes a name that is in use, so any packs can go in one agent", () => {
  expect(() => Tool.registry(packs.flatMap((pack) => pack.tools({})))).not.toThrow()
})

test.each(Contributed.all().map((pack) => [pack.name, pack] as const))("%s can be picked in Studio", (_, pack) => {
  expect(pack.description.trim()).not.toBe("")
  // The catalog lists a pack's tools before anyone has set its options.
  expect(pack.options.safeParse({}).success).toBe(true)
  expect(pack.tools({}).length).toBeGreaterThan(0)
})
