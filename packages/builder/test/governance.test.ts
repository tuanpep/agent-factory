import { expect, test } from "bun:test"
import { z } from "zod"

import type { Agent } from "@xone/agent/agent"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Tool } from "@xone/agent/tool"

import { Governance } from "../src/governance"

const read = Tool.define({
  name: "lookup",
  description: "Read.",
  input: z.object({}),
  effect: "read",
  risk: "read",
  execute: async () => "ok",
})
const write = Tool.define({
  name: "update",
  description: "Write.",
  input: z.object({}),
  effect: "unsafe",
  risk: "write",
  execute: async () => "ok",
})
const destroy = Tool.define({
  name: "erase",
  description: "Delete.",
  input: z.object({}),
  effect: "unsafe",
  risk: "destructive",
  execute: async () => "ok",
})

function agent(permission: Agent.Info["permission"]): Agent.Info {
  return {
    id: "agt",
    name: "orders",
    description: "",
    prompt: "",
    tools: [read, write, destroy],
    permission,
    maxSteps: 4,
    mode: "primary",
  }
}

test("tiers compile to permission rules and lock writes", () => {
  const held = Governance.hold(agent({ lookup: "allow", update: "allow", erase: "allow" }), "assisted", true)
  expect(held.permission).toMatchObject({ update: "ask", erase: "deny" })
  expect(held.noRemember).toEqual(["update", "erase"])
  expect(Governance.proposed([read, write, destroy])).toBe("sensitive")
  expect(Governance.hold(agent({ update: "allow" }), "read-only", false).permission).toEqual({ update: "allow" })
})

test("a changed operation risk is a label change", () => {
  const source = (risk: "read" | "write") => ({
    sources: [
      {
        type: "api" as const,
        id: "orders",
        name: "Orders",
        baseUrl: "https://orders.example.test",
        allowHosts: ["orders.example.test"],
        operations: [{ name: "update", method: "POST" as const, path: "/orders", risk }],
      },
    ],
  })
  expect(Governance.riskChanged(source("read"), source("write"))).toBe(true)
  expect(Governance.riskChanged(source("write"), source("write"))).toBe(false)
})

test("the observe report names writes that would start asking", () => {
  const report = Governance.changes(agent({ lookup: "allow", update: "allow", erase: "allow" }), "assisted")
  expect(report).toEqual([
    { tool: "update", from: "allow", to: "ask" },
    { tool: "erase", from: "allow", to: "deny" },
  ])
})

test("a tier never loosens a rule that denies some resources", () => {
  const held = Governance.hold(agent({ update: { "*": "allow", "prod/*": "deny" } }), "assisted", true)
  expect(PermissionPolicy.evaluate(held.permission!, "update", "prod/orders")).toBe("deny")
  expect(PermissionPolicy.evaluate(held.permission!, "update", "test/orders")).toBe("ask")
})
