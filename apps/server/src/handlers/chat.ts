import { Api } from "@xone/contracts/api"
import type { Assistant } from "@xone/expense/assistant"

import { Http } from "../http"

export function chatHandlers(assistant: Assistant.Assistant) {
  return {
    [Api.routes.chat.send.path]: {
      POST: async (req: Request) => {
        const input = await Http.body(req, Api.routes.chat.send.body)
        if ("response" in input) return input.response
        return assistant.chat
          .send(input.data.text)
          .then((reply) => Http.json(reply))
          .catch((cause: unknown) => {
            console.error("[chat]", cause)
            return Http.error("upstream", "The model request failed")
          })
      },
      DELETE: () => {
        assistant.chat.reset()
        return Http.empty()
      },
    },
  }
}
