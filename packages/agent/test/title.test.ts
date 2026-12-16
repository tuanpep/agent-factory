import { describe, expect, test } from "bun:test"

import { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Title } from "../src/title"

describe("Title.clean", () => {
  test("keeps the first line without quotes, marks or a full stop", () => {
    expect(Title.clean('"Plan a trip to Hanoi."')).toBe("Plan a trip to Hanoi")
    expect(Title.clean("Title: **Refactor the store**\nBecause it is long")).toBe("Refactor the store")
    expect(Title.clean("\n\n  Lập kế hoạch chi tiêu  \n")).toBe("Lập kế hoạch chi tiêu")
  })

  test("is undefined when nothing is left and cut to the limit", () => {
    expect(Title.clean('  ""  ')).toBeUndefined()
    expect(Title.clean("")).toBeUndefined()
    expect(Title.clean("word ".repeat(40))).toHaveLength(Title.MAX_LENGTH - 1)
  })
})

describe("Title.generate", () => {
  test("asks the model once with the task and returns the cleaned reply", async () => {
    const { model, requests } = ScriptedModel.create([{ text: '"Fix login redirect"' }])
    expect(await Title.generate(model, "pls fix the login redirect, it loops")).toBe("Fix login redirect")
    expect(requests).toHaveLength(1)
    expect(requests[0]!.messages.map((message) => message.role)).toEqual(["system", "user"])
    expect(requests[0]!.messages[1]!.content).toBe("pls fix the login redirect, it loops")
  })

  test("is undefined when the model fails or answers with a tool call", async () => {
    const failing = ScriptedModel.create([{ error: new Model.Error("provider", "down") }])
    expect(await Title.generate(failing.model, "task")).toBeUndefined()
    const calling = ScriptedModel.create([{ text: "Title", calls: [{ name: "x", arguments: {} }] }])
    expect(await Title.generate(calling.model, "task")).toBeUndefined()
  })
})
