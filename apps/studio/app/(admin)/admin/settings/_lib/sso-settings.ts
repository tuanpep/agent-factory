import { Auth } from "@xone/contracts/auth";
import { Secret } from "@xone/contracts/secret";
import { Settings } from "@xone/contracts/settings";

import type { Issues } from "@/app/_lib/issues";

export type SsoProviderDraft = {
  id: string;
  name: string;
  kind: Settings.SsoProvider["kind"];
  issuer: string;
  clientID: string;
  clientSecretRef: string;
  /** Write-only; never loaded from the server. Empty keeps the stored secret. */
  clientSecret: string;
  allowedEmailDomains: string[];
  defaultRole: Auth.Role;
  autoProvision: boolean;
};

export type SsoSecretWrite = { name: string; value: string };

export function draftOf(provider: Settings.SsoProvider): SsoProviderDraft {
  return {
    ...provider,
    allowedEmailDomains: [...provider.allowedEmailDomains],
    clientSecret: "",
  };
}

export function blankProvider(): SsoProviderDraft {
  return {
    id: "",
    name: "",
    kind: "oidc",
    issuer: "",
    clientID: "",
    clientSecretRef: "",
    clientSecret: "",
    allowedEmailDomains: [],
    defaultRole: "contributor",
    autoProvision: false,
  };
}

export function googleProvider(): SsoProviderDraft {
  return {
    ...blankProvider(),
    id: "google",
    name: "Google",
    issuer: "https://accounts.google.com",
    clientSecretRef: "GOOGLE_CLIENT_SECRET",
  };
}

export function githubProvider(): SsoProviderDraft {
  return {
    ...blankProvider(),
    id: "github",
    name: "GitHub",
    kind: "github",
    issuer: "https://github.com",
    clientSecretRef: "GITHUB_CLIENT_SECRET",
  };
}

/** Validates the provider rows and separates write-only secret values from the persisted settings. */
export function validateSsoSettings(
  drafts: SsoProviderDraft[],
  /** The signed-in admin: a secret typed here is stored as theirs, so sign-in has to read theirs. */
  adminID?: string,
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
      kind: draft.kind,
      issuer:
        draft.kind === "github" ? "https://github.com" : draft.issuer.trim(),
      clientID: draft.clientID.trim(),
      clientSecretRef: draft.clientSecretRef.trim(),
      allowedEmailDomains: draft.allowedEmailDomains
        .map((value) => value.trim())
        .filter(Boolean),
      defaultRole: draft.defaultRole,
      autoProvision: draft.autoProvision,
      ...(draft.clientSecret !== "" && adminID
        ? { clientSecretOwner: adminID }
        : {}),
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
