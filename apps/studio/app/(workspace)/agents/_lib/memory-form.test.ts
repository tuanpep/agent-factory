import { expect, it } from "vitest";

import {
  blankTopic,
  removeTopic,
  updateTopic,
  withExtraction,
  withRecall,
} from "./memory-form";

it("updates recall budget and omits a default recall object", () => {
  const base = {
    scope: "user_agent" as const,
    shared: { access: "none" as const },
  };
  expect(withRecall(base, { budgetChars: 1200 })).toEqual({
    ...base,
    recall: { mode: "relevant", budgetChars: 1200 },
  });
  expect(
    withRecall(
      { ...base, recall: { mode: "recent", budgetChars: 1200 } },
      { budgetChars: "" },
    ),
  ).toEqual({ ...base, recall: { mode: "recent" } });
  expect(
    withRecall(
      { ...base, recall: { mode: "recent", budgetChars: 1200 } },
      { mode: "relevant", budgetChars: "" },
    ),
  ).toEqual(base);
});

it("toggles extraction with defaults and edits topics with examples", () => {
  const base = {
    scope: "user_agent" as const,
    shared: { access: "none" as const },
  };
  const enabled = withExtraction(base, { enabled: true });
  expect(enabled.extraction).toEqual({
    enabled: true,
    topics: [],
    consolidate: true,
    procedural: "personal",
    proceduralThreshold: 2,
  });
  const topic = {
    ...blankTopic(),
    label: "budget",
    instructions: "Amounts",
    examples: ["Budget is 1,000 USD"],
  };
  const topics = [topic];
  expect(updateTopic(topics, 0, { kind: "preference" })).toEqual([
    { ...topic, kind: "preference" },
  ]);
  expect(updateTopic(topics, 5, { label: "none" })).toEqual(topics);
  expect(removeTopic(topics, 0)).toEqual([]);
});
