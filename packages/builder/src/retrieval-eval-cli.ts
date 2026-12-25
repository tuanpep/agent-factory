import path from "node:path"

import { RetrievalEval } from "./retrieval-eval"

// bun run eval:retrieval [-- --json] [-- --no-context]
const report = await RetrievalEval.run(await RetrievalEval.load(path.join(import.meta.dir, "../test/retrieval/v1")), {
  context: !process.argv.includes("--no-context"),
})
console.log(process.argv.includes("--json") ? JSON.stringify(report, null, 2) : RetrievalEval.format(report))
