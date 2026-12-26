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

  test("handles labeled, fenced and marked replies", () => {
    expect(Title.clean("**Title:** Refactor the store")).toBe("Refactor the store")
    expect(Title.clean("# Title: Refactor the store")).toBe("Refactor the store")
    expect(Title.clean("Title:\nRefactor the store")).toBe("Refactor the store")
    expect(Title.clean("```\nRefactor the store\n```")).toBe("Refactor the store")
    expect(Title.clean("**Refactor the store.**\r\nWhy")).toBe("Refactor the store")
  })

  test("drops closing punctuation and quotes in any order", () => {
    expect(Title.clean("'Plan'.")).toBe("Plan")
    expect(Title.clean("Fix login redirect?")).toBe("Fix login redirect")
    expect(Title.clean("修复登录跳转？")).toBe("修复登录跳转")
    expect(Title.clean("Refactor the store…")).toBe("Refactor the store")
  })

  test("is undefined when nothing is left and cut to the limit", () => {
    expect(Title.clean('  ""  ')).toBeUndefined()
    expect(Title.clean("")).toBeUndefined()
    expect(Title.clean("```")).toBeUndefined()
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

  test("reads only the start of a long task", async () => {
    const { model, requests } = ScriptedModel.create([{ text: "Long task" }])
    await Title.generate(model, "a".repeat(2500))
    expect(requests[0]!.messages[1]!.content).toHaveLength(2000)
  })

  test("is undefined when the reply was cut off", async () => {
    const { model } = ScriptedModel.create([{ text: "Fix the login redi", finishReason: "length" }])
    expect(await Title.generate(model, "task")).toBeUndefined()
  })

  test("is undefined when the model fails or answers with a tool call", async () => {
    const failing = ScriptedModel.create([{ error: new Model.Error("provider", "down") }])
    expect(await Title.generate(failing.model, "task")).toBeUndefined()
    const calling = ScriptedModel.create([{ text: "Title", calls: [{ name: "x", arguments: {} }] }])
    expect(await Title.generate(calling.model, "task")).toBeUndefined()
    const throwing: Model.Info = {
      id: "throwing",
      generate: () => {
        throw new Model.Error("provider", "sync")
      },
    }
    expect(await Title.generate(throwing, "task")).toBeUndefined()
  })
})
