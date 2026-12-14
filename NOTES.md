# NOTES

## Part 1: A plain chatbot

- Where does a chatbot's "memory" live?
- Reload the page vs restart the server:

## Part 2: One tool

- Message history diagram (who wrote each message):
- `tool_choice` auto / required / none:
- What strict mode guarantees:

## Part 3: The agent loop

- Why push the assistant message back unchanged?
- Why answer every tool call?
- Why does an agent need MAX_STEPS when a chatbot does not?
- Does the stated plan match what the agent does?

## Part 4: Several tools

- `[step N]` trace:
- Steps taken / parallel calls:
- Three runs compared:
- Vague tool description:
- Tool calls and errors, before vs after:

## Part 5: Observe, break and debug

1. Log:
2. Cost:
3. Failing tool:
4. Impossible task:
5. Runaway loop:
6. Prompt injection:
7. System prompt:
8. Human approval:
9. Output check:
10. Injection reaches the page:

## Part 6: Memory and context

1. Long-term memory:
2. Context size:
3. Compaction:
4. Short-term vs long-term memory:

## Part 7: Evaluation

| Task | Run | Pass | Steps | Tool errors | Tokens |
| ---- | --- | ---- | ----- | ----------- | ------ |

- Before/after comparison:
- Failure causes:

## Part 8: Agent or workflow?

1. Translations:
2. Customer emails:
3. Failing test:
4. Meeting notes:

## Part 9: Code mode

- One program the model wrote:
- Comparison table:

| Task | Mode | Pass | Model calls (steps) | Tool calls | Errors | Total tokens |
| ---- | ---- | ---- | ------------------- | ---------- | ------ | ------------ |

- Where code mode won or lost, and why:
- Wrong function name / failing tool:
- What the sandbox could see (`globalThis`):
- Prompt injection in code mode:
- Where the approval check lives, and why:
- What a real sandbox needs:
- Questions 1–4: 1. 2. 3. 4.

## Reflection

1.
2.
3.
4.
5.
