export * as HttpReranker from "./http"

import { HttpRequest } from "@xone/tools/http-request"
import { z } from "zod"

import type { Reranker } from "../reranker"

export interface Options {
  /** The full rerank endpoint. */
  url: string
  model?: string
  /** Read before each call, so a rotated key applies at once. Sent as a bearer token to the URL's host only. */
  apiKey?: () => Promise<string>
  approvedInternalHosts: readonly string[]
  gate?: (url: URL) => void
  timeoutMs: number
}

const Reply = z.object({
  results: z.array(z.object({ index: z.number().int().nonnegative(), relevance_score: z.number() })),
})

/**
 * The `/rerank` request that Cohere, Jina, vLLM and LiteLLM share. It goes through the shared transport, so Egress
 * inspects and pins the destination; a redirect is refused, since it would send passages somewhere else.
 */
export function create(options: Options): Reranker.Port {
  return {
    async rank(query, documents, signal) {
      const url = new URL(options.url)
      const apiKey = await options.apiKey?.()
      const response = await HttpRequest.send({
        url,
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ model: options.model, query, documents, top_n: documents.length }),
        auth: apiKey
          ? [
              {
                hosts: [url.host],
                scheme: url.protocol === "https:" ? "https" : "http",
                in: "header",
                name: "authorization",
                value: `Bearer ${apiKey}`,
              },
            ]
          : [],
        policy: {
          allowHosts: [url.hostname],
          approvedInternalHosts: options.approvedInternalHosts,
          gate: options.gate,
        },
        signal,
        timeoutMs: options.timeoutMs,
        maxBytes: 256 * 1024,
        maxRedirects: 0,
        overflow: "error",
      })
      const { results } = Reply.parse(JSON.parse(response.body))
      const scores = new Map(results.map((result) => [result.index, result.relevance_score]))
      if (results.length !== documents.length || documents.some((_, index) => !scores.has(index)))
        throw new Error("The reranker did not score every passage exactly once")
      return documents.map((_, index) => scores.get(index)!)
    },
  }
}
