import { client } from "@/app/_lib/client";
import { diffVersions } from "../../_lib/toolbox-diff";

/** What differs between two versions of a toolbox, field by field and tool by tool. */
export async function loadToolboxDiff(id: string, from: number, to: number) {
  const [before, after] = await Promise.all([
    client.toolbox.version(id, from),
    client.toolbox.version(id, to),
  ]);
  const changes = diffVersions(before, after);
  return {
    rows: [
      ...changes.spec,
      ...changes.tools.map((change) => ({
        path: change.toolName,
        before: change.before,
        after: change.after,
      })),
    ],
  };
}
