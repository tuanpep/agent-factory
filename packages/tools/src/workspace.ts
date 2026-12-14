export * as Workspace from "./workspace"

import { readdir } from "node:fs/promises"
import path from "node:path"

import { Tool } from "@xone/agent/tool"

/**
 * Resolves a file name the model gave against the workspace and refuses anything that lands outside it,
 * such as `../.env` or an absolute path.
 */
export function resolve(workspaceDir: string, filename: string) {
  const root = path.resolve(workspaceDir)
  const target = path.resolve(root, filename)
  const relative = path.relative(root, target)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Tool.Error(`'${filename}' is outside the workspace. Use a plain file name such as expenses.csv.`)
  }
  return target
}

/** Visible file names at the top of the workspace. */
export async function list(workspaceDir: string) {
  const entries = await readdir(workspaceDir, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort()
}
