import { Secret } from "@xone/contracts/secret";
import { Settings } from "@xone/contracts/settings";

import type { Issues } from "@/app/_lib/issues";

export type RerankerDraft = {
  enabled: boolean;
  url: string;
  model: string;
  apiKeyRef: string;
  /** Write-only; never loaded from the server. Empty keeps the stored secret. */
  apiKey: string;
  timeoutMs: number | string;
  candidates: number | string;
};

type Stored = Settings.Info["knowledge"]["reranker"];

export function rerankerDraft(stored: Stored): RerankerDraft {
  return {
    enabled: stored !== undefined,
    url: stored?.url ?? "",
    model: stored?.model ?? "",
    apiKeyRef: stored?.apiKeyRef ?? "",
    apiKey: "",
    timeoutMs: stored?.timeoutMs ?? 2000,
    candidates: stored?.candidates ?? 20,
  };
}

/** Validates the form and separates the write-only API key from the persisted setting. Disabled removes it. */
export function validateReranker(
  draft: RerankerDraft,
):
  | { reranker: Stored; secret?: { name: string; value: string } }
  | { issues: Issues } {
  if (!draft.enabled) return { reranker: undefined };
  const parsed = Settings.Info.shape.knowledge.safeParse({
    reranker: {
      url: draft.url.trim(),
      model: draft.model.trim() || undefined,
      apiKeyRef: draft.apiKeyRef.trim() || undefined,
      timeoutMs: draft.timeoutMs,
      candidates: draft.candidates,
    },
  });
  const issues: Issues = Object.fromEntries(
    (parsed.error?.issues ?? []).map((issue) => [
      issue.path.map(String).join("."),
      issue.message,
    ]),
  );
  if (draft.apiKey !== "") {
    const secret = Secret.PutInput.safeParse({ value: draft.apiKey });
    if (!secret.success)
      issues["reranker.apiKey"] =
        secret.error.issues[0]?.message ?? "Use a valid secret value";
    if (draft.apiKeyRef.trim() === "")
      issues["reranker.apiKeyRef"] = "Name the secret that stores the API key";
  }
  if (!parsed.success || Object.keys(issues).length > 0) return { issues };
  return {
    reranker: parsed.data.reranker,
    ...(draft.apiKey === ""
      ? {}
      : { secret: { name: draft.apiKeyRef.trim(), value: draft.apiKey } }),
  };
}
