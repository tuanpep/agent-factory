export * as Chat from "./chat"

import type { Chat as ChatContract } from "@xone/contracts/chat"

import type { Model } from "./model"

/**
 * A plain chatbot with no tools. Its whole memory is one array kept in the process: restart the server
 * and it forgets; reload the page and it does not.
 */
export function session(model: Model.Info, systemPrompt = "You are a helpful assistant.") {
  const messages: Model.Message[] = [{ role: "system", content: systemPrompt }]
  return {
    async send(text: string): Promise<ChatContract.Reply> {
      messages.push({ role: "user", content: text })
      // Send the WHOLE history every time: the API itself remembers nothing.
      const response = await model.generate({ messages })
      messages.push({ role: "assistant", content: response.message.content ?? "" })
      return { text: response.message.content ?? "", finishReason: response.finishReason, usage: response.usage }
    },
    reset() {
      messages.splice(1)
    },
  }
}
export type Session = ReturnType<typeof session>
