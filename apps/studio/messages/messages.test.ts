import { Toolbox } from "@xone/contracts/toolbox";
import { mergeMessages, messageKeys } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import sharedVi from "@xone/ui/messages/vi.json";
import { createTranslator } from "next-intl";
import { expect, it } from "vitest";

import { FIELD_LABEL_KEYS } from "../app/_lib/issues";
import en from "./en.json";
import vi from "./vi.json";

it("keeps both message catalogs aligned", () => {
  expect(messageKeys(vi).sort()).toEqual(messageKeys(en).sort());
});

it.each([
  ["en", mergeMessages(sharedEn, en)],
  ["vi", mergeMessages(sharedVi, vi)],
])("describes every native tool in %s", (locale, messages) => {
  const nativeTools = (
    messages as { Toolboxes?: { nativeTools?: Record<string, string> } }
  ).Toolboxes?.nativeTools;
  expect(nativeTools).toBeDefined();
  for (const tool of Toolbox.NATIVE_TOOLS) {
    expect(
      nativeTools?.[tool],
      `${locale} Toolboxes.nativeTools.${tool}`,
    ).toBeTruthy();
  }
});

it.each([
  ["en", en],
  ["vi", vi],
])("labels every field an issue summary looks up in %s", (_, messages) => {
  const fields: Record<string, string> = messages.Components.fields;
  expect(FIELD_LABEL_KEYS.filter((key) => !fields[key])).toEqual([]);
});

it.each([
  ["en", en],
  ["vi", vi],
])("names every agent tab differently in %s", (_, messages) => {
  const names = Object.values(messages.Agents.tabs);
  expect(new Set(names).size).toBe(names.length);
});

it.each([
  ["en", mergeMessages(sharedEn, en)],
  ["vi", mergeMessages(sharedVi, vi)],
])("parses every %s message", (locale, messages) => {
  const failed: string[] = [];
  const t = createTranslator({
    locale,
    messages: messages as Record<string, unknown>,
    onError: (error) => failed.push(error.message),
  });
  const format = t as unknown as (key: string, values: object) => string;
  messageKeys(messages).forEach((key) =>
    format(key, {
      name: "x",
      nameToken: "{name}",
      runToken: "{runId}",
      indexToken: "{index}",
      example: "report-{runId}-{index}",
      count: 1,
      kb: 1,
      value: 1,
      source: "server",
      names: "x, y",
      label: "x",
      labels: "x",
      version: 1,
      published: 1,
      revision: 1,
      time: "x",
      error: "x",
      model: "x",
      scheme: "x",
      mode: "x",
      state: "x",
      total: 1,
      prompt: 1,
      tools: 1,
      draft: 1,
      target: 1,
      baseline: "x",
      current: "x",
      tool: "x",
      field: "x",
      message: "x",
      date: "x",
      index: 1,
      action: "redact",
      allow: 1,
      ask: 1,
      deny: 1,
      // Run views.
      resources: "x",
      agent: "x",
      ms: 1,
      seconds: 1,
      step: 1,
      reason: "x",
      attempt: 1,
      from: "x",
      to: "x",
      repeats: 1,
      guardrail: "x",
      stage: "x",
      text: "x",
      used: 1,
      max: 1,
      limit: "x",
      status: "x",
      tokens: 1,
      toolbox: "x",
      case: 1,
      dataset: 1,
      number: 1,
      rule: "x",
      profile: "x",
      calls: "x",
      // Sampled evaluation.
      policy: "x",
      eligible: 1,
      selected: 1,
      scored: 1,
      failed: 1,
      unavailable: 1,
      pending: 1,
      coverage: "x",
      // Run audit.
      id: "x",
      characters: 1,
      fields: "x",
      digest: "x",
      scorer: "x",
      task: "x",
      // Scorer agreement.
      percent: 1,
      agreed: 1,
      labelled: 1,
      falsePass: 1,
      falseFail: 1,
      // MCP sign-in.
      email: "x",
      host: "x",
      hosts: "x",
      tier: "x",
      // Shared examples, earned autonomy and the portfolio.
      answer: "x",
      note: "x",
      runs: 1,
      needed: 1,
      reversals: 1,
      approved: 1,
      up: 1,
      down: 1,
      // Fixed process diagrams and the agent inventory.
      path: "x",
      row: 1,
      problem: "x",
      added: 1,
      updated: 1,
      skipped: 1,
      // MCP app review.
      size: 1,
    }),
  );
  expect(failed).toEqual([]);
});
