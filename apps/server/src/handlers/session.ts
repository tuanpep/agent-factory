import { Engine } from "@xone/agent/engine"
import { Api } from "@xone/contracts/api"
import type { Assistant } from "@xone/expense/assistant"

import { Http } from "../http"

export function sessionHandlers(assistant: Assistant.Assistant) {
  const engine = assistant.engine
  return {
    [Api.routes.session.list.path]: {
      GET: () => Http.json(engine.listSessions()),
      POST: async (req: Request) => {
        const input = await Http.body(req, Api.routes.session.create.body)
        if ("response" in input) return input.response
        try {
          return Http.json(engine.createSession(input.data), 201)
        } catch (cause) {
          if (cause instanceof Engine.UnknownError) return Http.error("bad_request", cause.message)
          throw cause
        }
      },
    },

    [Api.routes.session.get.path]: {
      GET: (req: Request & { params: { sessionID: string } }) => {
        const session = engine.getSession(req.params.sessionID)
        return session
          ? Http.json({ session, runs: engine.sessionRuns(session.id) })
          : Http.error("not_found", "No session with that ID")
      },
    },
  }
}
