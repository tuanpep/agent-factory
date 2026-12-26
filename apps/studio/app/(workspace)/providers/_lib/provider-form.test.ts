import { expect, it } from "vitest";

import { createProviderInput, updateProviderInput } from "./provider-form";

it("builds a multi-model create input, keeping model order and trimming values", () => {
  expect(
    createProviderInput({
      name: " OpenAI ",
      models: [" gpt-4.1-mini ", " gpt-4.1 "],
      baseUrl: " https://api.openai.com/v1 ",
      apiKey: "sk-valid-secret",
    }),
  ).toEqual({
    input: {
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-valid-secret",
    },
  });
  expect(
    createProviderInput({
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      baseUrl: "   ",
      apiKey: "sk-valid-secret",
    }),
  ).toEqual({
    input: {
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      apiKey: "sk-valid-secret",
    },
  });
});

it("rejects missing, duplicate and oversized model lists", () => {
  const noModels = createProviderInput({
    name: "OpenAI",
    models: [],
    baseUrl: "",
    apiKey: "sk-valid-secret",
  });
  expect(noModels).toHaveProperty("issues");
  if ("issues" in noModels) {
    expect(noModels.issues.models).toBe("Add at least one model");
  }

  const duplicate = createProviderInput({
    name: "OpenAI",
    models: ["gpt-4.1", " gpt-4.1 "],
    baseUrl: "",
    apiKey: "sk-valid-secret",
  });
  expect(duplicate).toHaveProperty("issues");
  if ("issues" in duplicate) {
    expect(duplicate.issues.models).toBe("List each model once");
  }

  const tooMany = createProviderInput({
    name: "OpenAI",
    models: Array.from({ length: 101 }, (_, index) => `gpt-${index}`),
    baseUrl: "",
    apiKey: "sk-valid-secret",
  });
  expect(tooMany).toHaveProperty("issues");
  if ("issues" in tooMany) {
    expect(tooMany.issues.models).toBe("Use at most 100 models");
  }
});

it("requires an API key on create and validates the base URL", () => {
  const missingKey = createProviderInput({
    name: "OpenAI",
    models: ["gpt-4.1-mini"],
    baseUrl: "",
    apiKey: "",
  });
  expect(missingKey).toHaveProperty("issues");
  if ("issues" in missingKey) {
    expect(missingKey.issues).toHaveProperty("apiKey");
  }

  const shortKey = createProviderInput({
    name: "OpenAI",
    models: ["gpt-4.1-mini"],
    baseUrl: "",
    apiKey: "short",
  });
  expect(shortKey).toHaveProperty("issues");
  if ("issues" in shortKey) {
    expect(shortKey.issues.apiKey).toBe(
      "Use a secret value of at least 8 characters",
    );
  }

  for (const baseUrl of [
    "ftp://example.com/v1",
    "https://example.com/v1?x=1",
    "https://example.com/v1#frag",
    "https://user:pass@example.com/v1",
  ]) {
    const badUrl = createProviderInput({
      name: "OpenAI",
      models: ["gpt-4.1-mini"],
      baseUrl,
      apiKey: "sk-valid-secret",
    });
    expect(badUrl).toHaveProperty("issues");
    if ("issues" in badUrl) {
      expect(badUrl.issues.baseUrl).toBe(
        "Use an http or https URL with a host and no credentials, query or fragment",
      );
    }
  }
});

it("builds an update input and omits a blank API key to keep the stored key", () => {
  expect(
    updateProviderInput(
      {
        name: "Renamed",
        models: ["gpt-4.1", "gpt-4.1-mini"],
        baseUrl: "",
        apiKey: "",
      },
      3,
    ),
  ).toEqual({
    input: {
      name: "Renamed",
      models: ["gpt-4.1", "gpt-4.1-mini"],
      revision: 3,
    },
  });
  expect(
    updateProviderInput(
      {
        name: "Renamed",
        models: ["gpt-4.1"],
        baseUrl: "   ",
        apiKey: "   ",
      },
      3,
    ),
  ).toEqual({ input: { name: "Renamed", models: ["gpt-4.1"], revision: 3 } });
  expect(
    updateProviderInput(
      {
        name: "Renamed",
        models: ["gpt-4.1", "gpt-4.1-mini"],
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-new-secret",
      },
      3,
    ),
  ).toEqual({
    input: {
      name: "Renamed",
      models: ["gpt-4.1", "gpt-4.1-mini"],
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-new-secret",
      revision: 3,
    },
  });
});

it("passes the provider kind through on create and update", () => {
  expect(
    createProviderInput({
      name: "Claude",
      kind: "anthropic",
      models: ["claude-sonnet-5"],
      baseUrl: "",
      apiKey: "sk-ant-valid-secret",
    }),
  ).toEqual({
    input: {
      name: "Claude",
      kind: "anthropic",
      models: ["claude-sonnet-5"],
      apiKey: "sk-ant-valid-secret",
    },
  });
  expect(
    updateProviderInput(
      {
        name: "Claude",
        kind: "anthropic",
        models: ["claude-sonnet-5"],
        baseUrl: "",
        apiKey: "",
      },
      1,
    ),
  ).toEqual({
    input: {
      name: "Claude",
      kind: "anthropic",
      models: ["claude-sonnet-5"],
      revision: 1,
    },
  });
});

it("parses optional per-model prices and rejects invalid JSON", () => {
  expect(
    createProviderInput({
      name: "OpenAI",
      models: ["gpt-4.1-mini"],
      baseUrl: "",
      apiKey: "sk-valid-secret",
      pricing: '{"gpt-4.1-mini":{"inputPerMTok":0.4,"outputPerMTok":1.6}}',
    }),
  ).toEqual({
    input: {
      name: "OpenAI",
      models: ["gpt-4.1-mini"],
      apiKey: "sk-valid-secret",
      pricing: { "gpt-4.1-mini": { inputPerMTok: 0.4, outputPerMTok: 1.6 } },
    },
  });
  expect(
    updateProviderInput(
      {
        name: "OpenAI",
        models: ["gpt-4.1-mini"],
        baseUrl: "",
        apiKey: "",
        pricing: "{bad",
      },
      1,
    ),
  ).toEqual({ issues: { pricing: "Enter valid JSON." } });
});

it("validates an update's provided API key", () => {
  const shortKey = updateProviderInput(
    {
      name: "Renamed",
      models: ["gpt-4.1"],
      baseUrl: "",
      apiKey: "short",
    },
    1,
  );
  expect(shortKey).toHaveProperty("issues");
  if ("issues" in shortKey) {
    expect(shortKey.issues.apiKey).toBe(
      "Use a secret value of at least 8 characters",
    );
  }
});

it("sends capability records as JSON, and clears them on update when blank", () => {
  const form = {
    name: "OpenAI",
    models: ["local-model"],
    baseUrl: "",
    apiKey: "sk-valid-secret",
  };
  expect(
    createProviderInput({
      ...form,
      capabilities: '{"local-model":{"vision":true}}',
    }),
  ).toMatchObject({
    input: { capabilities: { "local-model": { vision: true } } },
  });
  expect(
    updateProviderInput({ ...form, capabilities: "" }, 1),
  ).toMatchObject({ input: { capabilities: {} } });
  expect(
    createProviderInput({ ...form, capabilities: "{bad" }),
  ).toEqual({ issues: { capabilities: "Enter valid JSON." } });
});
