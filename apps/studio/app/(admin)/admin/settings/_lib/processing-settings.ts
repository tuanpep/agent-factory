import { Settings } from "@xone/contracts/settings";

import type { Issues } from "@/app/_lib/issues";

export type ServiceDraft = {
  host: string;
  location: string;
  operator: string;
  approved: boolean;
};

export function serviceDraft(
  service: Settings.ProcessingService,
): ServiceDraft {
  return {
    host: service.host,
    location: service.location ?? "",
    operator: service.operator ?? "",
    approved: service.approved,
  };
}

export function blankService(host = ""): ServiceDraft {
  return { host, location: "", operator: "", approved: false };
}

/** Checks each row with the contract's own schema; blank location and operator are left unset. */
export function validateServices(
  drafts: ServiceDraft[],
): { services: Settings.ProcessingService[] } | { issues: Issues } {
  const issues: Issues = {};
  const seen = new Set<string>();
  const services = drafts.flatMap((draft, index) => {
    const parsed = Settings.ProcessingService.safeParse({
      host: draft.host,
      location: draft.location.trim() || undefined,
      operator: draft.operator.trim() || undefined,
      approved: draft.approved,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        issues[`services.${index}.${issue.path.join(".")}`] = issue.message;
      return [];
    }
    if (seen.has(parsed.data.host))
      issues[`services.${index}.host`] = "List each host once";
    seen.add(parsed.data.host);
    return [parsed.data];
  });
  return Object.keys(issues).length ? { issues } : { services };
}
