import { Api } from "@xone/contracts/api"
import type { Host } from "@xone/agent/host"
import { Hono } from "hono"

import { Http } from "../http"

export function chatHandlers(assistant: Host.Info) {
  return new Hono()
    .post(Api.routes.chat.send.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.chat.send.body)
      if ("response" in input) return input.response
      return assistant.chat
        .send(input.data.text)
        .then((reply) => Http.json(reply))
        .catch((cause: unknown) => {
          console.error("[chat]", cause)
          return Http.error("upstream", "The model request failed")
        })
    })
    .delete(Api.routes.chat.reset.path, () => {
      assistant.chat.reset()
      return Http.empty()
    })
}
