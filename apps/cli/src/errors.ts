export * as Errors from "./errors"

export class Usage extends globalThis.Error {
  override name = "UsageError"
}

export class Cli extends globalThis.Error {
  override name = "CliError"
}

export function message(cause: unknown) {
  return cause instanceof globalThis.Error ? cause.message : String(cause)
}
