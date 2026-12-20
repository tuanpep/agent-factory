export * as Validate from "./validate"

import { ToolboxManifest } from "@xone/builder/toolbox-manifest"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Manifest } from "./manifest"

/** Validate a loaded manifest the same way the server's import route does. */
export function local(loaded: Manifest.Loaded): Toolbox.FieldError[] {
  const blocked = new Set(loaded.documentErrors.map((error) => JSON.stringify(error.path)))
  const errors = ToolboxManifest.validate(loaded.value, { documents: loaded.documents })
  return [...loaded.documentErrors, ...errors.filter((error) => !blocked.has(JSON.stringify(error.path)))]
}

/** The manifest as the server stores and exports it, ready to compare with a published export. */
export function canonical(
  loaded: Manifest.Loaded,
): { manifest: ReturnType<typeof ToolboxManifest.toManifest> } | { errors: Toolbox.FieldError[] } {
  const converted = ToolboxManifest.toSpec(loaded.value, { documents: loaded.documents })
  if ("errors" in converted) return converted
  return { manifest: ToolboxManifest.toManifest(converted.spec) }
}

export function format(errors: readonly { path: (string | number)[]; message: string }[]): string {
  return errors.map((error) => `${error.path.join(".") || "manifest"}: ${error.message}`).join("\n")
}
