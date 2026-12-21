import type { Knowledge } from "@xone/contracts/knowledge";

import { client } from "@/modules/auth/client";

import { downloadBlob } from "./download";

export async function downloadKnowledgeDocument(
  citation: Pick<
    Knowledge.Citation,
    "knowledgeBaseID" | "documentID" | "documentName"
  >,
) {
  const blob = await client.knowledge.download(
    citation.knowledgeBaseID,
    citation.documentID,
  );
  downloadBlob(blob, citation.documentName);
}
