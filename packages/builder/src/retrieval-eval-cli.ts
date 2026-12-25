import path from "node:path"

import { RetrievalEval } from "./retrieval-eval"

// bun run eval:retrieval [-- --json]
const report = await RetrievalEval.run(await RetrievalEval.load(path.join(import.meta.dir, "../test/retrieval/v1")))
console.log(process.argv.includes("--json") ? JSON.stringify(report, null, 2) : RetrievalEval.format(report))
