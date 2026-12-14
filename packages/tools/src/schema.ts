export * as Schema from "./schema"

/** Strict-mode JSON Schema for a tool that takes no arguments. */
export const none = { type: "object", properties: {}, required: [], additionalProperties: false }
