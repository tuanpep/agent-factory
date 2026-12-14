import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"

import { Assistant } from "../src/assistant"

test("the default agent has the workspace, time and note tools", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-assistant-"))
  await Bun.write(path.join(directory, "xone.json"), "{}")
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  const { engine } = Assistant.create(config, { model: ScriptedModel.create([]).model, store: Store.memory() })
  expect(engine.summaries()).toMatchObject([{ name: Assistant.NAME, mode: "primary" }])
  expect(engine.summaries()[0]!.tools).toEqual(
    expect.arrayContaining(["list_files", "read_file", "write_file", "get_current_time", "save_note", "read_notes"]),
  )
  await rm(directory, { recursive: true, force: true })
})
