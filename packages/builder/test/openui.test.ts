import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Presentation } from "@xone/contracts/presentation"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { OpenUI } from "../src/openui"
import { RegistryStore } from "../src/registry-store"
import { adminActor } from "./lib/native"

const FORM = `root = Stack([title, form])
title = Title("Book a visit")
form = Form("visit", [nameField, dayField], [submitBtn])
nameField = Input("name", "Name", "Your name")
dayField = Select("day", "Day", ["Monday", "Tuesday"])
submitBtn = Button("Submit", @ToAssistant("Book this visit"), "primary")`

const DASHBOARD = `root = Stack([title, summary, stats, table])
title = Title("Launch readiness")
summary = Text("One of two checks is ready.")
stats = Card([ready, review], "Summary")
ready = Stat("Ready", "1")
review = Stat("In review", "1")
table = Table(["Check", "Status"], [["Documentation", "Ready"], ["Accessibility", "In review"]])`

describe("OpenUI.present", () => {
  test("stores a finished form and a Markdown fallback", () => {
    const shown = OpenUI.present(`Please fill this in.\n\n\`\`\`openui\n${FORM}\n\`\`\``)
    expect(shown?.presentation).toEqual({ ...Presentation.CHAT, document: FORM })
    expect(shown?.answer).toBe("Please fill this in.")
  })

  test("stores a snapshot dashboard and derives Markdown when none is given", () => {
    const shown = OpenUI.present(DASHBOARD)
    expect(shown?.presentation.document).toBe(DASHBOARD)
    expect(shown?.answer).toContain("Launch readiness")
    expect(shown?.answer).toContain("Documentation")
  })

  test("keeps ordinary Markdown and rejects live queries", () => {
    expect(OpenUI.present("Hello.")).toBeUndefined()
    expect(
      OpenUI.present(`root = Stack([table])
table = Table(["A"], Query("rows", {}, []))`),
    ).toBeUndefined()
  })

  test("a realistic snapshot table fits the raised document cap", () => {
    const rows = Array.from(
      { length: 120 },
      (_, index) => `["Check ${index} documentation accessibility localization", "Ready for the next review cycle"]`,
    ).join(", ")
    const document = `root = Stack([table])\ntable = Table(["Check", "Status"], [${rows}])`
    expect(document.length).toBeGreaterThan(8192)
    expect(document.length).toBeLessThanOrEqual(Presentation.DOCUMENT_MAX)
    expect(OpenUI.present(document)?.presentation.document).toBe(document)
  })
})

describe("OpenUI compile", () => {
  test("an opted-in agent receives the library prompt and stores a presentation", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "xone-openui-"))
    const config = await Config.load({ directory })
    const scripted = ScriptedModel.create([{ text: `\`\`\`openui\n${DASHBOARD}\n\`\`\`` }])
    const builder = await Builder.create(config, {
      newInstallMode: "observe",
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      files: FileStore.memory(),
      native: { workspaceDir: path.join(directory, "workspace") },
      runs: Store.memory(),
      model: scripted.model,
    })
    try {
      const saved = await builder.agents.create(
        AgentSpec.Input.parse({ name: "dash", prompt: "Answer with dashboards.", openui: true }),
        adminActor,
      )
      if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
      const run = await builder.engine.run({ task: "status", agentID: saved.spec.id })
      expect(run.status).toBe("completed")
      expect(run.presentation).toMatchObject({ ...Presentation.CHAT, document: DASHBOARD })
      expect(run.answer).toContain("Launch readiness")
      const system = scripted.requests[0]?.messages[0]?.content
      expect(system).toContain("OpenUI")
      expect(system).toContain("Ordinary answers stay Markdown.")
    } finally {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
