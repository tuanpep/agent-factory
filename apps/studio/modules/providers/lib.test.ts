import { expect, it } from "vitest";

import { createProviderInput, updateProviderInput } from "./lib";

it("validates create-provider input and omits a blank base URL", () => {
  expect(
    createProviderInput({
      name: " OpenAI ",
      model: " gpt-4.1-mini ",
      baseUrl: " ",
      apiKey: "sk-valid-secret",
    }),
  ).toEqual({
    input: { name: "OpenAI", model: "gpt-4.1-mini", apiKey: "sk-valid-secret" },
  });
  expect(
    createProviderInput({
      name: "OpenAI",
      model: "gpt-4.1-mini",
      baseUrl: " https://api.openai.com/v1 ",
      apiKey: "sk-valid-secret",
    }),
  ).toEqual({
    input: {
      name: "OpenAI",
      model: "gpt-4.1-mini",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-valid-secret",
    },
  });
  const missingKey = createProviderInput({
    name: "OpenAI",
    model: "gpt-4.1-mini",
    baseUrl: "",
    apiKey: "",
  });
  expect(missingKey).toHaveProperty("issues");
  if ("issues" in missingKey)
    expect(missingKey.issues).toHaveProperty("apiKey");
  const badUrl = createProviderInput({
    name: "OpenAI",
    model: "gpt-4.1-mini",
    baseUrl: "ftp://example.com",
    apiKey: "sk-valid-secret",
  });
  expect(badUrl).toHaveProperty("issues");
  if ("issues" in badUrl) expect(badUrl.issues).toHaveProperty("baseUrl");
});

it("validates update-provider input and omits a blank API key to keep the stored key", () => {
  expect(
    updateProviderInput({
      name: "Renamed",
      model: "gpt-4.1",
      baseUrl: "",
      apiKey: "",
    }),
  ).toEqual({ input: { name: "Renamed", model: "gpt-4.1" } });
  expect(
    updateProviderInput({
      name: "Renamed",
      model: "gpt-4.1",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-new-secret",
    }),
  ).toEqual({
    input: {
      name: "Renamed",
      model: "gpt-4.1",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-new-secret",
    },
  });
});
