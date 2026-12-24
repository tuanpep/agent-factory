import { Auth } from "@xone/contracts/auth";
import { Secret } from "@xone/contracts/secret";
import { Settings } from "@xone/contracts/settings";

import type { Issues } from "@/app/_lib/issues";

export type SsoProviderDraft = {
  id: string;
  name: string;
  /** Kept as stored: saving must not turn a Google or GitHub provider into a plain OIDC one. */
  type: Settings.SsoProviderType;
  issuer: string;
  clientID: string;
  clientSecretRef: string;
  /** Write-only; never loaded from the server. Empty keeps the stored secret. */
  clientSecret: string;
  allowedEmailDomains: string[];
  defaultRole: Auth.Role;
  autoProvision: boolean;
  /** Already saved: linked identities are keyed on its ID, so ID and type no longer change. */
  stored: boolean;
};

export type SsoSecretWrite = { name: string; value: string };

export function draftOf(provider: Settings.SsoProvider): SsoProviderDraft {
  return {
    ...provider,
    allowedEmailDomains: [...provider.allowedEmailDomains],
    clientSecret: "",
    stored: true,
  };
}

const known = {
  google: { id: "google", name: "Google", secret: "GOOGLE_CLIENT_SECRET" },
  github: { id: "github", name: "GitHub", secret: "GITHUB_CLIENT_SECRET" },
};

/** `base`, or `base` with the first number from 2 that nobody uses. */
function unused(base: string, taken: string[], separator: string) {
  if (!taken.includes(base)) return base;
  let number = 2;
  while (taken.includes(`${base}${separator}${number}`)) number += 1;
  return `${base}${separator}${number}`;
}

/** A new row. Google and GitHub arrive prefilled, without reusing a provider ID or a secret name. */
export function blankProvider(
  type: Settings.SsoProviderType = "oidc",
  taken: { ids?: string[]; secrets?: string[] } = {},
): SsoProviderDraft {
  const preset = type === "oidc" ? undefined : known[type];
  return {
    id: preset ? unused(preset.id, taken.ids ?? [], "-") : "",
    name: preset?.name ?? "",
    type,
    issuer: "",
    clientID: "",
    clientSecretRef: preset
      ? unused(preset.secret, taken.secrets ?? [], "_")
      : "",
    clientSecret: "",
    allowedEmailDomains: [],
    defaultRole: "contributor",
    autoProvision: false,
    stored: false,
  };
}

/** Domains where anyone can get an address. Short on purpose: it prompts a second look, it is not a filter. */
const PUBLIC_MAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "proton.me",
];

/** Why saving this row could let people in that the admin does not expect. Saving is never blocked. */
export function registrationRisks(draft: SsoProviderDraft) {
  if (!draft.autoProvision) return { publicDomains: [], github: false };
  return {
    publicDomains: draft.allowedEmailDomains
      .map((value) => value.trim().toLowerCase().replace(/^@/, ""))
      .filter((value) => PUBLIC_MAIL_DOMAINS.includes(value)),
    github: draft.type === "github",
  };
}

/** Validates the provider rows and separates write-only secret values from the persisted settings. */
export function validateSsoSettings(
  drafts: SsoProviderDraft[],
):
  | { providers: Settings.SsoProvider[]; secrets: SsoSecretWrite[] }
  | { issues: Issues } {
  const issues: Issues = {};
  const providers: Settings.SsoProvider[] = [];
  const secrets: SsoSecretWrite[] = [];
  const ids = new Set<string>();

  drafts.forEach((draft, index) => {
    const prefix = `providers.${index}`;
    const parsed = Settings.SsoProvider.safeParse({
      id: draft.id.trim(),
      name: draft.name.trim(),
      type: draft.type,
      // Google and GitHub have one issuer each, which the contract fills in.
      issuer:
        draft.type === "oidc"
          ? draft.issuer.trim()
          : draft.issuer.trim() || undefined,
      clientID: draft.clientID.trim(),
      clientSecretRef: draft.clientSecretRef.trim(),
      allowedEmailDomains: draft.allowedEmailDomains
        .map((value) => value.trim())
        .filter(Boolean),
      defaultRole: draft.defaultRole,
      autoProvision: draft.autoProvision,
    });

    if (parsed.success) {
      if (ids.has(parsed.data.id)) {
        issues[`${prefix}.id`] = "Provider ids must be unique";
      } else {
        ids.add(parsed.data.id);
        providers.push(parsed.data);
      }
    } else {
      for (const issue of parsed.error.issues) {
        const path = issue.path.map(String).join(".");
        issues[`${prefix}.${path}`] = issue.message;
      }
    }

    if (draft.clientSecret !== "") {
      const secret = Secret.PutInput.safeParse({ value: draft.clientSecret });
      if (!secret.success) {
        issues[`${prefix}.clientSecret`] =
          secret.error.issues[0]?.message ?? "Use a valid secret value";
      }
      const name = Secret.Name.safeParse(draft.clientSecretRef.trim());
      if (secret.success && name.success) {
        secrets.push({ name: name.data, value: draft.clientSecret });
      }
    }
  });

  return Object.keys(issues).length > 0 ? { issues } : { providers, secrets };
}
