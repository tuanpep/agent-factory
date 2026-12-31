import { Settings } from "@xone/contracts/settings";

import { toIssues } from "@/app/_lib/issues";

/** Reads the two run limit fields. An empty field is no limit. */
export function validateRunLimits(fields: {
  perUser: number | string;
  total: number | string;
}) {
  const parsed = Settings.RunLimits.safeParse(
    Object.fromEntries(
      Object.entries(fields).flatMap(([key, value]) =>
        value === "" ? [] : [[key, Number(value)]],
      ),
    ),
  );
  return parsed.success
    ? { runLimits: parsed.data }
    : {
        issues: toIssues(
          parsed.error.issues.map((issue) => ({
            path: ["runLimits", ...issue.path],
            message: issue.message,
          })),
        ),
      };
}
