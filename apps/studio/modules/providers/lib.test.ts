import { expect, it } from "vitest";

import { createProviderInput, updateProviderInput } from "./lib";

it("validates create-provider input and omits a blank base URL", () => {
  expect(
    createProviderInput({
      name: " OpenAI ",
      models: [" gpt-4.1-mini ", "gpt-4.1"],
      baseUrl: " ",
      apiKey: "sk-valid-secret",
    }),
  ).toEqual({
    input: {
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      apiKey: "sk-valid-secret",
    },
  });
  expect(
    createProviderInput({
      name: "OpenAI",
      models: ["gpt-4.1-mini"],
      baseUrl: " https://api.openai.com/v1 ",
      apiKey: "sk-valid-secret",
    }),
  ).toEqual({
    input: {
      name: "OpenAI",
      models: ["gpt-4.1-mini"],
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-valid-secret",
    },
  });
  const missingKey = createProviderInput({
    name: "OpenAI",
    models: ["gpt-4.1-mini"],
    baseUrl: "",
    apiKey: "",
  });
  expect(missingKey).toHaveProperty("issues");
  if ("issues" in missingKey)
    expect(missingKey.issues).toHaveProperty("apiKey");
  const badUrl = createProviderInput({
    name: "OpenAI",
    models: ["gpt-4.1-mini"],
    baseUrl: "ftp://example.com",
    apiKey: "sk-valid-secret",
  });
  expect(badUrl).toHaveProperty("issues");
  if ("issues" in badUrl) expect(badUrl.issues).toHaveProperty("baseUrl");
  const noModels = createProviderInput({
    name: "OpenAI",
    models: [],
    baseUrl: "",
    apiKey: "sk-valid-secret",
  });
  expect(noModels).toHaveProperty("issues");
  if ("issues" in noModels) expect(noModels.issues).toHaveProperty("models");
});

it("validates update-provider input and omits a blank API key to keep the stored key", () => {
  expect(
    updateProviderInput({
      name: "Renamed",
      models: ["gpt-4.1"],
      baseUrl: "",
      apiKey: "",
    }),
  ).toEqual({ input: { name: "Renamed", models: ["gpt-4.1"] } });
  expect(
    updateProviderInput({
      name: "Renamed",
      models: ["gpt-4.1", "gpt-4.1-mini"],
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-new-secret",
    }),
  ).toEqual({
    input: {
      name: "Renamed",
      models: ["gpt-4.1", "gpt-4.1-mini"],
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-new-secret",
    },
  });
});
