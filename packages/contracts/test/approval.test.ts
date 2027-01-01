import { expect, test } from "bun:test"

import { Api } from "../src/api"
import { Approval } from "../src/approval"

test("approval routes and reserved kinds", () => {
  expect(Api.routes.approval.list).toMatchObject({ method: "GET", path: "/api/approvals" })
  expect(Api.routes.approval.get).toMatchObject({ method: "GET", path: "/api/approvals/:approvalID" })
  expect(Api.routes.approval.approve).toMatchObject({ method: "POST", path: "/api/approvals/:approvalID/approve" })
  expect(Api.routes.approval.reject).toMatchObject({ method: "POST", path: "/api/approvals/:approvalID/reject" })
  expect(Approval.Kind.options).toEqual(["agent", "toolbox", "library", "access", "promotion", "hiring", "provider"])
  expect(Approval.LIVE_KINDS).toEqual(["agent", "toolbox", "library", "access", "promotion", "hiring"])
  expect(Approval.ListQuery.parse({})).toEqual({})
  expect(Approval.DecideInput.parse({})).toEqual({})
})
