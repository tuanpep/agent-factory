import { McpApp } from "@xone/contracts/mcp-app";
import type { Toolbox } from "@xone/contracts/toolbox";

/** One host per line, as the admin typed them; `invalid` names the lines the server would refuse. */
export function parseHosts(text: string) {
  const hosts = [
    ...new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  return {
    hosts,
    invalid: hosts.filter((host) => McpApp.hostProblem(host) !== undefined),
  };
}

/** The tools with an interface of their own, and whether the draft's differs from what is published. */
export function interfaces(
  detail: Pick<Toolbox.Detail, "draftApps" | "publishedApps">,
) {
  return Object.entries(detail.draftApps ?? {}).flatMap(([tool, app]) =>
    app.hash
      ? [
          {
            tool,
            hash: app.hash,
            size: app.size ?? 0,
            hosts: [
              ...new Set([
                ...(app.csp?.connectDomains ?? []),
                ...(app.csp?.resourceDomains ?? []),
              ]),
            ],
            published: detail.publishedApps?.[tool]?.hash,
          },
        ]
      : [],
  );
}

/** The lines between the unchanged start and end, removed and added. */
export function changedLines(before: string, after: string) {
  const left = before.split("\n");
  const right = after.split("\n");
  let start = 0;
  while (
    start < left.length &&
    start < right.length &&
    left[start] === right[start]
  )
    start++;
  let end = 0;
  while (
    end < left.length - start &&
    end < right.length - start &&
    left[left.length - 1 - end] === right[right.length - 1 - end]
  )
    end++;
  return [
    ...left.slice(start, left.length - end).map((line) => `- ${line}`),
    ...right.slice(start, right.length - end).map((line) => `+ ${line}`),
  ].join("\n");
}
