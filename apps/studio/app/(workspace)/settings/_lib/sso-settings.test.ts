import { describe, expect, it } from "vitest";

import { blankProvider, draftOf, validateSsoSettings } from "./sso-settings";

const base = {
  ...blankProvider(),
  id: "acme",
  name: "Acme",
  issuer: "https://id.example.test",
  clientID: "client-1",
  clientSecretRef: "OIDC_CLIENT_SECRET",
};

describe("validateSsoSettings", () => {
  it("trims provider fields and separates write-only secrets", () => {
    const parsed = validateSsoSettings([
      {
        ...base,
        id: " acme ",
        name: " Acme ",
        issuer: " https://id.example.test ",
        clientID: " client-1 ",
        clientSecretRef: " OIDC_CLIENT_SECRET ",
        clientSecret: "client-secret-value-123",
        allowedEmailDomains: ["example.test", " "],
      },
    ]);
    expect(parsed).toEqual({
      providers: [
        {
          id: "acme",
          name: "Acme",
          type: "oidc",
          issuer: "https://id.example.test",
          clientID: "client-1",
          clientSecretRef: "OIDC_CLIENT_SECRET",
          allowedEmailDomains: ["example.test"],
          defaultRole: "contributor",
          autoProvision: false,
        },
      ],
      secrets: [
        { name: "OIDC_CLIENT_SECRET", value: "client-secret-value-123" },
      ],
    });
  });

  it("omits blank secret values so an existing secret is kept", () => {
    const parsed = validateSsoSettings([base]);
    expect("secrets" in parsed && parsed.secrets).toEqual([]);
  });

  it("keeps a social provider's type through an edit", () => {
    const parsed = validateSsoSettings([
      { ...base, type: "google", issuer: "https://accounts.google.com" },
    ]);
    expect(parsed).toMatchObject({ providers: [{ type: "google" }] });
  });

  it("reports field issues and duplicate provider ids", () => {
    const parsed = validateSsoSettings([
      base,
      { ...base, name: "" },
      { ...base, id: "acme", clientSecret: "short" },
    ]);
    expect(parsed).toMatchObject({
      issues: {
        "providers.1.name": expect.any(String),
        "providers.2.id": "Provider ids must be unique",
        "providers.2.clientSecret": expect.any(String),
      },
    });
  });

  it("drops the write-only value when turning a saved provider into a draft", () => {
    const draft = draftOf({
      id: "acme",
      name: "Acme",
      type: "oidc",
      issuer: "https://id.example.test",
      clientID: "client-1",
      clientSecretRef: "OIDC_CLIENT_SECRET",
      allowedEmailDomains: ["example.test"],
      defaultRole: "contributor",
      autoProvision: false,
    });
    expect(draft.clientSecret).toBe("");
  });
});
