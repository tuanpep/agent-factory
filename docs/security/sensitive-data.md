# Sensitive data policy

A platform policy that finds personal data without each builder adding a guardrail. Admins edit it in Studio under
Admin, Settings, Sensitive data (`sensitiveData` in platform settings). It applies to every agent, before any
guardrail of its own.

| Stage | What is screened |
| -- | -- |
| Input | The task and later messages |
| Tool results | What a tool returns, before the model or the run record sees it |
| Output | The answer, including streamed text |
| Memory | Every memory write by an agent, a person or background extraction |
| Upload | Files added to a conversation and documents added to a knowledge base |

## Modes

`observe` is the default for every install, new or upgraded: content is unchanged and the configuration audit records
where and which kinds were found (`config.sensitive.observed`), once a day per stage and set of kinds per server
process. `enforce` redacts each match (`***`) or, with the block action, refuses the content. A matched value is never
written to logs, the audit or error messages; refusals name the kinds only. Builders' own PII guardrails and the
existing default redaction of memory writes are unchanged.

## National ID formats

The formats are rows of `NATIONAL_IDS` in `packages/agent/src/guardrail.ts`; add a country by adding a row and invented
cases to the test set.

- Vietnam: 12-digit citizen identity card (province code 001 to 096), 9-digit old card only after a label such as
  `CMND`, and passport (`B`, `C` or `E` and seven digits).
- United States: Social Security number. United Kingdom: National Insurance number.

Builders' PII guardrails and the default memory redaction use the same list, so they now find the Vietnamese formats too.

## Test set results

`packages/agent/test/fixtures/sensitive-vn.json` holds invented data only. The test
`packages/agent/test/sensitive-vn.test.ts` fails when these numbers change.

| Kind | Found | Missed | Wrongly matched |
| -- | -- | -- | -- |
| National ID | 14 | 3 | 1 |
| Phone | 2 | 0 | 4 |
| Email | 1 | 0 | 0 |
| Card, IBAN | not in this set | | 0 |

Missed: a citizen ID written in groups of three, an old nine-digit card without its label, and a lower-case passport
number. Wrongly matched: a 12-digit tracking number starting with a province code counts as a national ID, and order,
contract, account and tracking numbers of nine to fifteen digits count as phone numbers. Check these against the
customer's documents before enforcing; dropping the phone kind removes most false matches.

## Limits

- A file that is not text (PDF, Office) cannot be rewritten. Knowledge passages, search and reads use redacted text,
  but the stored original is kept as uploaded. A conversation file is kept as uploaded and screened when a tool reads
  it; with the block action it is refused.
- Images are read only through OCR.
- File names and tool arguments are not screened by this policy.

## Assumption

The first customer's country is not agreed (AGE-123). Vietnam is assumed, and the US and UK formats stay.
