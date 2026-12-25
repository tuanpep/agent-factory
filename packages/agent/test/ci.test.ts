import { expect, test } from "bun:test"

// The PostgreSQL suites skip themselves without these variables, so in CI a missing one must fail the job.
const required = ["XONE_TEST_DATABASE_URL"]

test("CI provides what the PostgreSQL suites need", () => {
  expect(process.env.CI ? required.filter((name) => !process.env[name]) : []).toEqual([])
})
