import { expect, test } from "bun:test"

// The PostgreSQL and S3 suites skip themselves without these variables, so in CI a missing one must fail the job.
const required = [
  "XONE_TEST_DATABASE_URL",
  "XONE_TEST_S3_ENDPOINT",
  "XONE_TEST_S3_BUCKET",
  "XONE_TEST_S3_ACCESS_KEY",
  "XONE_TEST_S3_SECRET_KEY",
]

test("CI provides what the PostgreSQL suites need", () => {
  expect(process.env.CI ? required.filter((name) => !process.env[name]) : []).toEqual([])
})
