import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Id } from "../src/id"
import { Score } from "../src/score"
import { Settings } from "../src/settings"

describe("Score contracts", () => {
  test("accepts scorer and user scores in 0..1 and rejects out-of-range values", () => {
    const score: Score.Info = {
      id: Id.create("score"),
      runID: "run_1",
      agentID: Id.create("agent"),
      agentVersion: 2,
      scorerID: "helpful",
      value: 0.75,
      reason: "Clear answer",
      source: "scorer",
      createdAt: "2026-01-01T00:00:00.000Z",
    }
    expect(Score.Info.parse(score)).toEqual(score)
    expect(Score.Info.parse({ ...score, value: 0, source: "user" }).source).toBe("user")
    expect(Score.Info.safeParse({ ...score, value: 1.1 }).success).toBe(false)
    expect(Score.Info.safeParse({ ...score, source: "human" }).success).toBe(false)
    expect(Id.Score.safeParse(score.id).success).toBe(true)
  })

  test("validates feedback rating and exposes the run feedback route", () => {
    expect(Score.FeedbackInput.parse({ rating: "up" })).toEqual({ rating: "up" })
    expect(Score.FeedbackInput.parse({ rating: "down", reason: " Wrong tool " })).toEqual({
      rating: "down",
      reason: "Wrong tool",
    })
    expect(Score.FeedbackInput.safeParse({ rating: "sideways" }).success).toBe(false)
    expect(Api.routes.run.feedback).toMatchObject({
      method: "POST",
      path: "/api/runs/:runID/feedback",
      body: Score.FeedbackInput,
      response: expect.anything(),
    })
    expect(Score.FEEDBACK_SCORER_ID).toBe("feedback")
  })

  test("exposes agent and run score routes with the Score shape", () => {
    expect(Api.routes.agent.scores).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/scores",
      response: expect.anything(),
    })
    expect(Api.routes.run.scores).toMatchObject({
      method: "GET",
      path: "/api/runs/:runID/scores",
      response: expect.anything(),
    })
  })

  test("settings include a non-negative scoring judge budget", () => {
    expect(Settings.Info.parse({}).scoring).toEqual({ budget: 1 })
    expect(Settings.Info.parse({ scoring: { budget: 0.5 } }).scoring.budget).toBe(0.5)
    expect(Settings.Info.safeParse({ scoring: { budget: -1 } }).success).toBe(false)
  })
})
