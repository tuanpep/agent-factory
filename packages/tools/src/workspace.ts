export * as Workspace from "./workspace"

import { lstatSync, readlinkSync, realpathSync } from "node:fs"
import { readdir } from "node:fs/promises"
import path from "node:path"

import { Tool } from "@xone/agent/tool"

const MAX_LINKS = 16

/**
 * Resolves a file name the model gave against the workspace and refuses anything that lands outside it, such as
 * `../.env`, an absolute path, or a symbolic link inside the workspace that points out of it. Returns the real path,
 * so what is checked is what is opened.
 */
export function resolve(workspaceDir: string, filename: string) {
  const root = real(path.resolve(workspaceDir))
  const target = real(path.resolve(root, filename))
  const relative = path.relative(root, target)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Tool.Error(`'${filename}' is outside the workspace. Use a plain file name such as notes.txt.`)
  }
  return target
}

/**
 * The path with every symbolic link resolved. A part that does not exist yet (a file about to be created) keeps its
 * name under the real path of its nearest existing parent; a link that points nowhere is followed to where it points,
 * because writing through it would create that file.
 */
function real(target: string, depth = 0): string {
  if (depth > MAX_LINKS) throw new Tool.Error("Too many symbolic links.")
  try {
    return realpathSync(target)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw new Tool.Error(`Cannot resolve the path: ${cause}`)
  }
  const parent = path.dirname(target)
  if (parent === target) return target
  const link = lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(target) : undefined
  return link === undefined
    ? path.join(real(parent, depth), path.basename(target))
    : real(path.resolve(real(parent, depth), link), depth + 1)
}

/**
 * Visible file names at the top of the optional read-only local source. A missing or empty source has no files
 * instead of failing, so an operator can mount a folder only when they have shared inputs.
 */
export async function list(workspaceDir: string | undefined) {
  if (!workspaceDir) return []
  const entries = await readdir(workspaceDir, { withFileTypes: true }).catch((cause: unknown) => {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return []
    throw cause
  })
  return entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort()
}
