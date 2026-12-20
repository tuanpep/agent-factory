import type { Artifact } from "@xone/contracts/artifact";

import { client } from "@/modules/auth/client";

import { downloadBlob } from "./download";

export async function downloadArtifact(runID: string, file: Artifact.Info) {
  const response = await client.run.download(
    runID,
    file.id,
    AbortSignal.timeout(15_000),
  );
  downloadBlob(await response.blob(), file.filename);
}
