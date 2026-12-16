import type { Artifact } from "@xone/contracts/artifact";
import { Client } from "@xone/contracts/client";

const client = Client.create();

export async function downloadArtifact(runID: string, file: Artifact.Info) {
  const response = await client.run.download(
    runID,
    file.id,
    AbortSignal.timeout(15_000),
  );
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.filename;
  try {
    anchor.click();
  } finally {
    // Give the browser time to start loading the URL before releasing its bytes.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
