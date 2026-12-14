// Writes config.schema.json so editors validate and complete xone.json.
import { z } from "zod"

import { Config } from "../src/config"

const schema = z.toJSONSchema(Config.Info, { io: "input" })
await Bun.write(new URL("../config.schema.json", import.meta.url), JSON.stringify(schema, null, 2) + "\n")
