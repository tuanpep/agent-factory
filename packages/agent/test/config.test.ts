import { expect, test } from "bun:test"
import path from "node:path"

import { Config } from "../src/config"
import { tmpProject } from "./lib/project"

test("loads bootstrap settings and resolves the working directory", async () => {
  await using project = await tmpProject()
  const config = await Config.load({
    directory: `${project.directory}/workspace`,
    env: {
      XONE_PORT: "4321",
      XONE_DATABASE_URL: "postgres://example/xone",
      XONE_S3_ENDPOINT: "http://minio:9000",
      XONE_S3_BUCKET: "bucket",
      XONE_S3_ACCESS_KEY: "key",
      XONE_S3_SECRET_KEY: "secret",
    },
  })
  expect(config).toEqual({
    directory: expect.stringContaining("workspace"),
    port: 4321,
    databaseURL: "postgres://example/xone",
    files: {
      endpoint: "http://minio:9000",
      bucket: "bucket",
      accessKeyId: "key",
      secretAccessKey: "secret",
    },
  })
})

test("uses bootstrap defaults and treats blank env values as unset", async () => {
  const config = await Config.load({
    directory: ".",
    env: { XONE_PORT: "", XONE_DATABASE_URL: " " },
  })
  expect(config.port).toBe(3001)
  expect(config.databaseURL).toBe("postgres://xone:xone@127.0.0.1:5433/xone")
})

test("loads without any environment variables", async () => {
  const config = await Config.load({ directory: "." })
  expect(config).not.toHaveProperty("apiKey")
  expect(config).not.toHaveProperty("baseURL")
  expect(config.port).toBe(3001)
})

test("defaults the working directory to the repository root, not the caller's cwd", async () => {
  const config = await Config.load()
  expect(config.directory).toBe(path.resolve(import.meta.dir, "../../.."))
})
