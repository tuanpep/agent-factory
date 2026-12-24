import { client } from "@/app/_lib/client";
import { diffVersions } from "../../_lib/toolbox-diff";

/** What differs between two versions of a toolbox, field by field and tool by tool. */
export async function loadToolboxDiff(id: string, from: number, to: number) {
  const [before, after] = await Promise.all([
    client.toolbox.version(id, from),
    client.toolbox.version(id, to),
  ]);
  const changes = diffVersions(before, after);
  // Tools are frozen at publish: a draft has none, which is not the same as having dropped them.
  const tools =
    before.status === "draft" || after.status === "draft" ? [] : changes.tools;
  const present = (value: string) =>
    value === "(missing)" ? undefined : value;
  return {
    rows: [
      ...changes.spec.map((change) => ({
        path: change.path,
        before: present(change.before),
        after: present(change.after),
      })),
      ...tools.map((change) => ({
        path: change.toolName,
        before: change.before?.slice(0, 8),
        after: change.after?.slice(0, 8),
      })),
    ],
  };
}
