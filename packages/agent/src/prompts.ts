export * as Prompts from "./prompts"

/** Used when the product gives no system prompt of its own. */
export const DEFAULT_SYSTEM = `You are a careful assistant. Use tools when they help.
Before each tool call, write one sentence saying what you will do and why.
If a person rejects an action, do not retry it; explain what you could not do.`

export const COMPACTION = `You compress the earlier steps of an agent run into a checkpoint the agent will continue from.
The input is a JSON list of messages. It may start with an earlier "[Summary of earlier steps]" checkpoint: merge it into the new one, do not repeat it.
Write exactly these sections, as terse bullet points:
## Goal
## Facts found
Numbers, dates, currencies, units, names and file names, copied exactly as they appear. Include where each came from.
## Actions taken
Tools called with their key arguments and results, and files written.
## Open items / next step
Use only what the messages say. Do not invent, guess or round any fact. Leave out chatter.`
