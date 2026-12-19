#!/usr/bin/env bun
import { Cli } from "./cli"

process.exitCode = await Cli.run(process.argv.slice(2))
