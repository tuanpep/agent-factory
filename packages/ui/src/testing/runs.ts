/**
 * Runs recorded from a real server with the scripted model, and the facts both sites must show for each.
 * `apps/server/test/run-timeline.test.ts` records them and fails when a fresh run no longer reads the same.
 */
import recorded from "./runs.json";

export type RunName = keyof typeof recorded;

export const RUNS = recorded;

const REVIEW = "The claim needs review.";
const DECISION = { amount: "42", decision: "review" };

export type ShownFacts = {
  status: string | null;
  result: Record<string, string>;
  warnings: string[];
  issues: string[];
  sources: string[];
};

export const EXPECTED: Record<
  RunName,
  ShownFacts & {
    answer: string | null;
    error: string | null;
    files: string[];
  }
> = {
  success: {
    status: "Completed",
    answer: REVIEW,
    error: null,
    result: DECISION,
    warnings: [],
    issues: [],
    sources: ["expense-policy.txt"],
    files: ["review-report.md"],
  },
  invalidResult: {
    status: "Failed",
    answer: null,
    error:
      "The model finished without calling 'submit_result' with a valid result.",
    result: {},
    warnings: [],
    issues: [],
    sources: [],
    files: [],
  },
  missingFile: {
    status: "Completed",
    answer: "No report.",
    error: null,
    result: DECISION,
    warnings: ["Required output file 'review-report.md' is missing."],
    issues: [],
    sources: [],
    files: [],
  },
  refusal: {
    status: "The model refused to answer",
    answer:
      "The model refused to answer: I cannot approve a claim without a receipt.",
    error: null,
    result: {},
    warnings: [],
    issues: [],
    sources: [],
    files: [],
  },
  cancelled: {
    status: "Stopped: cancelled",
    answer: "The run was cancelled.",
    error: null,
    result: {},
    warnings: [],
    issues: ["tickets_create_ticket: Not run", "limits_get_limit: Not run"],
    sources: [],
    files: [],
  },
  deniedTicket: {
    status: "Completed",
    answer: REVIEW,
    error: null,
    result: DECISION,
    warnings: [],
    issues: ["tickets_create_ticket: Declined"],
    sources: [],
    files: ["review-report.md"],
  },
  lostResponse: {
    status: "Completed",
    answer: REVIEW,
    error: null,
    result: DECISION,
    warnings: [],
    issues: [
      "tickets_create_ticket: Failed, effect unknown — Error: Tool 'tickets_create_ticket' timed out after 1000 ms.",
    ],
    sources: [],
    files: ["review-report.md"],
  },
  cancelledWrite: {
    status: "Stopped: cancelled",
    answer: "The run was cancelled.",
    error: null,
    result: {},
    warnings: [],
    issues: [
      "tickets_create_ticket: Failed, effect unknown — Error: Request cancelled.",
    ],
    sources: [],
    files: [],
  },
  interruptedWrite: {
    status: "Completed",
    answer: "Stop.",
    error: null,
    result: {},
    warnings: [],
    issues: ["tickets_create_ticket: Interrupted, effect unknown"],
    sources: [],
    files: [],
  },
};

/** Reads the shared result views back out of a rendered page. */
export function shownFacts(root: HTMLElement): ShownFacts {
  const all = (selector: string) => [...root.querySelectorAll(selector)];
  const text = (node: Element | null | undefined) => node?.textContent ?? "";
  const items = (label: string) =>
    all('[role="group"]')
      .filter(
        (node) =>
          text(
            node.ownerDocument.getElementById(
              node.getAttribute("aria-labelledby") ?? "",
            ),
          ) === label,
      )
      .flatMap((node) => [
        ...node.querySelectorAll(".mantine-Alert-message > *"),
      ])
      .map(text);
  const status = all('[role="status"]')
    .map(text)
    .find((value) => value.startsWith("Run status: "));
  return {
    status: status?.slice("Run status: ".length) ?? null,
    result: Object.fromEntries(
      all('section[aria-label="Result"] dt').map((name) => [
        text(name),
        text(name.nextElementSibling),
      ]),
    ),
    warnings: items("Warnings"),
    issues: items("Actions that did not succeed"),
    sources: all('section[aria-label="Sources"] .mantine-Paper-root p')
      .filter((_, index) => index % 2 === 0)
      .map(text),
  };
}
