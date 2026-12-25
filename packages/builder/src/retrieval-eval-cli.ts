import path from "node:path"

import { RetrievalEval } from "./retrieval-eval"
import { HttpReranker } from "./reranker/http"

// bun run eval:retrieval [-- --json] [-- --no-context] [-- --reranker <url> [--reranker-model <name>]]
const option = (name: string) => {
  const index = process.argv.indexOf(name)
  return index < 0 ? undefined : process.argv[index + 1]
}
const url = option("--reranker")
// The operator typed the address, which approves an internal one. No API key: use a local or keyless endpoint.
const reranker = url
  ? {
      port: HttpReranker.create({
        url,
        model: option("--reranker-model"),
        approvedInternalHosts: [new URL(url).hostname],
        timeoutMs: 10_000,
      }),
      candidates: 20,
      timeoutMs: 10_000,
    }
  : undefined
const report = await RetrievalEval.run(await RetrievalEval.load(path.join(import.meta.dir, "../test/retrieval/v1")), {
  context: !process.argv.includes("--no-context"),
  reranker,
})
console.log(process.argv.includes("--json") ? JSON.stringify(report, null, 2) : RetrievalEval.format(report))
