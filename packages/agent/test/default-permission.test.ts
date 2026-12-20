import { describe, expect, test } from "bun:test"

import { Settings } from "@xone/contracts/settings"

import { PermissionPolicy } from "../src/permission/policy"

describe("fail-closed default permissions", () => {
  test("platform settings default to no wildcard allow", () => {
    expect(Settings.Info.parse({}).permission).toEqual({})
  })

  test("an unmatched tool defaults by effect: read allows, idempotent and unsafe ask", () => {
    expect(PermissionPolicy.evaluate({}, "list_files", undefined, "read")).toBe("allow")
    expect(PermissionPolicy.evaluate({}, "orders_update", undefined, "idempotent")).toBe("ask")
    expect(PermissionPolicy.evaluate({}, "money_send", undefined, "unsafe")).toBe("ask")
  })
})
