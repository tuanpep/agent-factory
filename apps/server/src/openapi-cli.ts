/**
 * `bun run openapi write` regenerates docs/openapi.json. `bun run openapi check <base.json>` fails when the current
 * document breaks that one (docs/public-api.md). CI runs it against the base branch of a pull request.
 */
import path from "node:path"

import { ApiCompatibility } from "@xone/contracts/api-compatibility"

import { PublicApi } from "./public-api"

const [command, base] = process.argv.slice(2)

if (command === "write") {
  const file = path.join(import.meta.dir, "../../../docs/openapi.json")
  await Bun.write(file, `${JSON.stringify(PublicApi.document(), null, 2)}\n`)
} else if (command === "check" && base) {
  const problems = ApiCompatibility.breaking(await Bun.file(base).json(), PublicApi.document())
  if (problems.length) {
    console.error(`Breaking changes to the public API (see docs/public-api.md):\n  ${problems.join("\n  ")}`)
    process.exit(1)
  }
  console.log("The public API has no breaking change.")
} else {
  console.error("Usage: openapi write | openapi check <base.json>")
  process.exit(1)
}
